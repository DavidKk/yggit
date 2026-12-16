use crate::updater::trust::{
    normalize_sha256_hex, validate_update_url, verify_minisign_signature, SecurityViolationCode,
    UpdatePlatformAsset, UpdateSecurityError,
};
use flate2::read::GzDecoder;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tar::{Archive, EntryType};

const MAX_REDIRECT_HOPS: usize = 5;
const STREAM_CHUNK_SIZE: usize = 65_536;

#[derive(Debug)]
pub enum FetchOrSecurityError {
    Network(String),
    Security(UpdateSecurityError),
}

impl std::fmt::Display for FetchOrSecurityError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Network(msg) => write!(f, "{msg}"),
            Self::Security(sec) => write!(f, "{sec}"),
        }
    }
}

impl From<UpdateSecurityError> for FetchOrSecurityError {
    fn from(value: UpdateSecurityError) -> Self {
        Self::Security(value)
    }
}

#[derive(Debug, Clone)]
pub struct VerifiedStagedUpdate {
    pub version: String,
    pub sha256: String,
    pub size: u64,
    pub staging_run_dir: PathBuf,
    pub verified_archive_path: PathBuf,
    pub extracted_bundle_path: Option<PathBuf>,
}

fn generate_nonce_hex() -> Result<String, String> {
    let mut raw = [0u8; 16];
    getrandom::getrandom(&mut raw).map_err(|e| format!("CSPRNG failure: {e}"))?;
    Ok(raw.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn sha256_hex_of_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Open an HTTPS connection following redirects manually so every single hop is validated against `ALLOWED_UPDATE_HOSTS`.
fn open_allowlisted_https_reader(
    initial_url: &str,
    read_timeout_secs: u64,
) -> Result<Box<dyn Read + Send + Sync>, FetchOrSecurityError> {
    let mut current_url = validate_update_url(initial_url, true)?;
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(read_timeout_secs))
        .user_agent(&format!("Yggit-Desktop-Updater/{}", env!("CARGO_PKG_VERSION")))
        .build();

    for _hop in 0..=MAX_REDIRECT_HOPS {
        let result = agent.get(current_url.as_str()).call();
        match result {
            Ok(response) => {
                let status = response.status();
                if matches!(status, 301 | 302 | 303 | 307 | 308) {
                    let location = response.header("Location").ok_or_else(|| {
                        FetchOrSecurityError::Network(format!("HTTP {status} redirect missing Location header"))
                    })?;
                    let resolved = current_url.join(location).map_err(|e| {
                        UpdateSecurityError::new(
                            SecurityViolationCode::InvalidUrl,
                            format!("Invalid redirect Location '{location}': {e}"),
                        )
                    })?;
                    current_url = validate_update_url(resolved.as_str(), false)?;
                    continue;
                }
                if (200..300).contains(&status) {
                    return Ok(response.into_reader());
                }
                return Err(FetchOrSecurityError::Network(format!(
                    "Unexpected HTTP status {status}"
                )));
            }
            Err(ureq::Error::Status(code, _resp)) => {
                return Err(FetchOrSecurityError::Network(format!("HTTP error {code}")));
            }
            Err(ureq::Error::Transport(transport)) => {
                return Err(FetchOrSecurityError::Network(format!(
                    "HTTPS transport error: {transport}"
                )));
            }
        }
    }

    Err(FetchOrSecurityError::Security(UpdateSecurityError::new(
        SecurityViolationCode::UntrustedHost,
        "Too many redirect hops during update fetch",
    )))
}

/// Read bounded bytes from an allowlisted HTTPS endpoint, aborting immediately if response exceeds `max_bytes`.
pub fn fetch_bounded_https_bytes(
    initial_url: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, FetchOrSecurityError> {
    let mut reader = open_allowlisted_https_reader(initial_url, 20)?;
    let mut out = Vec::new();
    let mut buf = [0u8; 16_384];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| FetchOrSecurityError::Network(format!("Read error: {e}")))?;
        if n == 0 {
            break;
        }
        if (out.len() as u64) + (n as u64) > max_bytes {
            return Err(FetchOrSecurityError::Security(UpdateSecurityError::new(
                SecurityViolationCode::SizeOutOfBounds,
                format!("Response exceeded maximum permitted byte limit ({max_bytes} bytes)"),
            )));
        }
        out.extend_from_slice(&buf[..n]);
    }
    Ok(out)
}

/// Prepare a `0700` private staging directory under `<appDataDir>/updates-staging/run-<nonce>` (never `/tmp`).
pub fn create_private_staging_run_dir(app_data_dir: &Path) -> Result<PathBuf, String> {
    let root = app_data_dir.join("updates-staging");
    fs::create_dir_all(&root).map_err(|e| format!("Failed to create updates-staging root: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("Failed to enforce 0700 on updates-staging: {e}"))?;
    }

    // Purge any stale leftover run-* directories from previous interrupted downloads
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name.to_string_lossy().starts_with("run-") {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }

    let nonce = generate_nonce_hex()?;
    let run_dir = root.join(format!("run-{nonce}"));
    fs::create_dir(&run_dir).map_err(|e| format!("Failed to create isolated run dir: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&run_dir, fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("Failed to enforce 0700 on run dir: {e}"))?;
    }

    Ok(run_dir)
}

fn normalize_lexical_path(base: &Path) -> Option<PathBuf> {
    let mut normalized = PathBuf::new();
    for comp in base.components() {
        match comp {
            Component::Prefix(_) | Component::RootDir => return None,
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized.pop() {
                    return None;
                }
            }
            Component::Normal(part) => normalized.push(part),
        }
    }
    if normalized.as_os_str().is_empty() {
        None
    } else {
        Some(normalized)
    }
}

/// Gate 4: Safely unpack `.app.tar.gz` inside private staging while rejecting `..` traversal and symlink escapes.
pub fn extract_tar_gz_bundle_safely(
    tar_gz_file: &mut File,
    extract_root: &Path,
    expected_top_bundle_name: &str,
) -> Result<PathBuf, UpdateSecurityError> {
    tar_gz_file.seek(SeekFrom::Start(0)).map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::ArchiveTraversal,
            format!("Failed to seek archive stream: {e}"),
        )
    })?;

    fs::create_dir_all(extract_root).map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::ArchiveTraversal,
            format!("Failed to prepare extract directory: {e}"),
        )
    })?;

    let decoder = GzDecoder::new(tar_gz_file);
    let mut archive = Archive::new(decoder);
    let entries = archive.entries().map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::ArchiveTraversal,
            format!("Invalid tar archive stream: {e}"),
        )
    })?;

    for raw_entry in entries {
        let mut entry = raw_entry.map_err(|e| {
            UpdateSecurityError::new(
                SecurityViolationCode::ArchiveTraversal,
                format!("Corrupted tar entry: {e}"),
            )
        })?;
        let rel_path = entry
            .path()
            .map_err(|e| {
                UpdateSecurityError::new(
                    SecurityViolationCode::ArchiveTraversal,
                    format!("Invalid tar entry path: {e}"),
                )
            })?
            .into_owned();

        // Explicitly reject any parent `..` or root `/` component before normalization
        for comp in rel_path.components() {
            if matches!(
                comp,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            ) {
                return Err(UpdateSecurityError::new(
                    SecurityViolationCode::ArchiveTraversal,
                    format!("Archive entry '{}' contains forbidden path traversal", rel_path.display()),
                ));
            }
        }

        let Some(clean_rel) = normalize_lexical_path(&rel_path) else {
            continue;
        };

        let first_seg = clean_rel
            .components()
            .next()
            .and_then(|c| match c {
                Component::Normal(s) => s.to_str(),
                _ => None,
            })
            .unwrap_or("");
        if first_seg != expected_top_bundle_name {
            return Err(UpdateSecurityError::new(
                SecurityViolationCode::ArchiveTraversal,
                format!(
                    "Archive entry '{}' falls outside expected bundle '{}'",
                    clean_rel.display(),
                    expected_top_bundle_name
                ),
            ));
        }

        let entry_type = entry.header().entry_type();
        let dest_path = extract_root.join(&clean_rel);

        match entry_type {
            EntryType::Directory => {
                fs::create_dir_all(&dest_path).map_err(|e| {
                    UpdateSecurityError::new(
                        SecurityViolationCode::ArchiveTraversal,
                        format!("Failed to create directory '{}': {e}", clean_rel.display()),
                    )
                })?;
            }
            EntryType::Regular | EntryType::Continuous => {
                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| {
                        UpdateSecurityError::new(
                            SecurityViolationCode::ArchiveTraversal,
                            format!("Failed to create parent dir: {e}"),
                        )
                    })?;
                }
                let mut out_file = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&dest_path)
                    .map_err(|e| {
                        UpdateSecurityError::new(
                            SecurityViolationCode::ArchiveTraversal,
                            format!("Failed to create file '{}': {e}", clean_rel.display()),
                        )
                    })?;
                std::io::copy(&mut entry, &mut out_file).map_err(|e| {
                    UpdateSecurityError::new(
                        SecurityViolationCode::ArchiveTraversal,
                        format!("Failed to unpack '{}': {e}", clean_rel.display()),
                    )
                })?;
                #[cfg(unix)]
                if let Ok(mode) = entry.header().mode() {
                    use std::os::unix::fs::PermissionsExt;
                    let safe_mode = if mode & 0o111 != 0 { 0o755 } else { 0o644 };
                    let _ = fs::set_permissions(&dest_path, fs::Permissions::from_mode(safe_mode));
                }
            }
            EntryType::Symlink => {
                let link_target = entry
                    .link_name()
                    .map_err(|e| {
                        UpdateSecurityError::new(
                            SecurityViolationCode::SymlinkEscape,
                            format!("Failed to read symlink target: {e}"),
                        )
                    })?
                    .ok_or_else(|| {
                        UpdateSecurityError::new(
                            SecurityViolationCode::SymlinkEscape,
                            "Symlink entry missing target",
                        )
                    })?
                    .into_owned();

                if link_target.is_absolute() {
                    return Err(UpdateSecurityError::new(
                        SecurityViolationCode::SymlinkEscape,
                        format!("Absolute symlink target '{}' is forbidden", link_target.display()),
                    ));
                }

                let parent_rel = clean_rel.parent().unwrap_or_else(|| Path::new(""));
                let combined = parent_rel.join(&link_target);
                let resolved_rel = normalize_lexical_path(&combined).ok_or_else(|| {
                    UpdateSecurityError::new(
                        SecurityViolationCode::SymlinkEscape,
                        format!("Symlink '{}' escapes archive root", clean_rel.display()),
                    )
                })?;

                let resolved_top = resolved_rel
                    .components()
                    .next()
                    .and_then(|c| match c {
                        Component::Normal(s) => s.to_str(),
                        _ => None,
                    })
                    .unwrap_or("");
                if resolved_top != expected_top_bundle_name {
                    return Err(UpdateSecurityError::new(
                        SecurityViolationCode::SymlinkEscape,
                        format!(
                            "Symlink '{}' escapes bundle '{}' -> '{}'",
                            clean_rel.display(),
                            expected_top_bundle_name,
                            resolved_rel.display()
                        ),
                    ));
                }

                #[cfg(unix)]
                {
                    if let Some(parent) = dest_path.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    std::os::unix::fs::symlink(&link_target, &dest_path).map_err(|e| {
                        UpdateSecurityError::new(
                            SecurityViolationCode::SymlinkEscape,
                            format!("Failed to create verified symlink: {e}"),
                        )
                    })?;
                }
            }
            other => {
                return Err(UpdateSecurityError::new(
                    SecurityViolationCode::ArchiveTraversal,
                    format!("Forbidden tar entry type {other:?} in update bundle"),
                ));
            }
        }
    }

    let bundle_path = extract_root.join(expected_top_bundle_name);
    if !bundle_path.is_dir() {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::ArchiveTraversal,
            format!("Extracted archive did not produce '{expected_top_bundle_name}'"),
        ));
    }
    Ok(bundle_path)
}

/// Gate 5: OS-level binary structure and signature integrity pre-flight check before touching live app files.
pub fn verify_os_binary_integrity(
    bundle_or_installer_path: &Path,
) -> Result<(), UpdateSecurityError> {
    #[cfg(target_os = "macos")]
    {
        let main_bin = bundle_or_installer_path
            .join("Contents")
            .join("MacOS")
            .join("yggit-desktop");
        let app_server = bundle_or_installer_path
            .join("Contents")
            .join("Resources")
            .join("app-root")
            .join("server.js");
        let helper_app = bundle_or_installer_path
            .join("Contents")
            .join("Helpers")
            .join("YggitRuntime.app");
        let fallback_sidecar = bundle_or_installer_path
            .join("Contents")
            .join("MacOS")
            .join("yggit-node");

        if !main_bin.is_file() || !app_server.is_file() || (!helper_app.is_dir() && !fallback_sidecar.is_file()) {
            return Err(UpdateSecurityError::new(
                SecurityViolationCode::OsCodesignInvalid,
                "Extracted macOS bundle is missing required executable or server components",
            ));
        }

        let verify_bundle = |target: &Path| -> Result<(), UpdateSecurityError> {
            let output = std::process::Command::new("/usr/bin/codesign")
                .args(["--verify", "--deep", "--strict"])
                .arg(target)
                .output()
                .map_err(|e| {
                    UpdateSecurityError::new(
                        SecurityViolationCode::OsCodesignInvalid,
                        format!("Failed to execute /usr/bin/codesign verification: {e}"),
                    )
                })?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(UpdateSecurityError::new(
                    SecurityViolationCode::OsCodesignInvalid,
                    format!("macOS codesign verification rejected bundle: {}", stderr.trim()),
                ));
            }
            Ok(())
        };

        if helper_app.is_dir() {
            verify_bundle(&helper_app)?;
        }
        verify_bundle(bundle_or_installer_path)?;
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        let mut f = File::open(bundle_or_installer_path).map_err(|e| {
            UpdateSecurityError::new(
                SecurityViolationCode::OsCodesignInvalid,
                format!("Failed to open staged Windows installer: {e}"),
            )
        })?;
        let mut header = [0u8; 64];
        f.read_exact(&mut header).map_err(|_| {
            UpdateSecurityError::new(
                SecurityViolationCode::OsCodesignInvalid,
                "Staged Windows installer is smaller than a valid PE header",
            )
        })?;
        if &header[0..2] != b"MZ" {
            return Err(UpdateSecurityError::new(
                SecurityViolationCode::OsCodesignInvalid,
                "Staged Windows installer lacks valid MZ executable signature",
            ));
        }
        let pe_offset = u32::from_le_bytes([header[60], header[61], header[62], header[63]]) as u64;
        f.seek(SeekFrom::Start(pe_offset)).map_err(|_| {
            UpdateSecurityError::new(
                SecurityViolationCode::OsCodesignInvalid,
                "Invalid PE header offset in staged installer",
            )
        })?;
        let mut pe_sig = [0u8; 4];
        f.read_exact(&mut pe_sig).map_err(|_| {
            UpdateSecurityError::new(
                SecurityViolationCode::OsCodesignInvalid,
                "Truncated PE signature in staged installer",
            )
        })?;
        if &pe_sig != b"PE\0\0" {
            return Err(UpdateSecurityError::new(
                SecurityViolationCode::OsCodesignInvalid,
                "Staged Windows installer failed PE signature verification",
            ));
        }
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = bundle_or_installer_path;
        Ok(())
    }
}

/// Verify an already-written file handle against exact byte size, SHA-256 digest, and Ed25519 signature.
pub fn verify_artifact_handle_cryptography(
    file: &mut File,
    expected_size: u64,
    expected_sha256: &str,
    signature_b64: &str,
    pubkey_b64: &str,
    expected_version: &str,
) -> Result<String, UpdateSecurityError> {
    let normalized_expected_sha = normalize_sha256_hex(expected_sha256)?;
    file.sync_all().map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::HashMismatch,
            format!("Failed to flush staged update file: {e}"),
        )
    })?;

    let meta = file.metadata().map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::SizeOutOfBounds,
            format!("Failed to stat staged update file: {e}"),
        )
    })?;
    if meta.len() != expected_size {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::SizeOutOfBounds,
            format!(
                "Staged file length {} does not match manifest size {}",
                meta.len(),
                expected_size
            ),
        ));
    }

    file.seek(SeekFrom::Start(0)).map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::HashMismatch,
            format!("Failed to rewind staged update file: {e}"),
        )
    })?;

    let mut all_bytes = Vec::with_capacity(expected_size as usize);
    file.read_to_end(&mut all_bytes).map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::HashMismatch,
            format!("Failed to read staged update bytes: {e}"),
        )
    })?;

    if (all_bytes.len() as u64) != expected_size {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::SizeOutOfBounds,
            "Read byte count diverged from expected size",
        ));
    }

    let actual_sha = sha256_hex_of_bytes(&all_bytes);
    if actual_sha != normalized_expected_sha {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::HashMismatch,
            format!("SHA-256 digest mismatch (expected {normalized_expected_sha}, got {actual_sha})"),
        ));
    }

    verify_minisign_signature(
        &all_bytes,
        signature_b64,
        pubkey_b64,
        Some(expected_version),
        SecurityViolationCode::ArtifactSignatureInvalid,
    )?;

    Ok(actual_sha)
}

/// Full Gates 1 + 3 + 4 + 5 download and tamper-proof verification pipeline.
/// Automatically wipes `staging_run_dir` if ANY check fails.
pub fn download_and_verify_release_artifact<F>(
    app_data_dir: &Path,
    version: &str,
    asset: &UpdatePlatformAsset,
    pubkey_b64: &str,
    mut on_progress: F,
) -> Result<VerifiedStagedUpdate, FetchOrSecurityError>
where
    F: FnMut(u64, u64, bool),
{
    let staging_run_dir =
        create_private_staging_run_dir(app_data_dir).map_err(FetchOrSecurityError::Network)?;

    let pipeline_result = (|| -> Result<VerifiedStagedUpdate, FetchOrSecurityError> {
        let mut reader = open_allowlisted_https_reader(&asset.url, 120)?;
        let file_name = if cfg!(target_os = "windows") {
            "update-installer.exe"
        } else {
            "update-bundle.app.tar.gz"
        };
        let archive_path = staging_run_dir.join(file_name);

        let mut file_opts = OpenOptions::new();
        file_opts.read(true).write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            file_opts.mode(0o600);
        }
        let mut file = file_opts.open(&archive_path).map_err(|e| {
            FetchOrSecurityError::Network(format!("Failed to open exclusive staging file: {e}"))
        })?;

        let mut received: u64 = 0;
        let mut streaming_hasher = Sha256::new();
        let mut buf = vec![0u8; STREAM_CHUNK_SIZE];

        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| FetchOrSecurityError::Network(format!("Download stream interrupted: {e}")))?;
            if n == 0 {
                break;
            }
            received += n as u64;
            if received > asset.size {
                return Err(FetchOrSecurityError::Security(UpdateSecurityError::new(
                    SecurityViolationCode::SizeOutOfBounds,
                    format!(
                        "Streamed payload exceeded declared manifest size ({} > {})",
                        received, asset.size
                    ),
                )));
            }
            streaming_hasher.update(&buf[..n]);
            file.write_all(&buf[..n]).map_err(|e| {
                FetchOrSecurityError::Network(format!("Failed to write staging chunk: {e}"))
            })?;
            on_progress(received, asset.size, false);
        }

        if received != asset.size {
            return Err(FetchOrSecurityError::Security(UpdateSecurityError::new(
                SecurityViolationCode::SizeOutOfBounds,
                format!(
                    "Truncated download stream (received {received} bytes, expected {})",
                    asset.size
                ),
            )));
        }

        // Transition UI to cryptographic verification phase
        on_progress(asset.size, asset.size, true);

        let stream_sha: String = streaming_hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let expected_sha = normalize_sha256_hex(&asset.sha256)?;
        if stream_sha != expected_sha {
            return Err(FetchOrSecurityError::Security(UpdateSecurityError::new(
                SecurityViolationCode::HashMismatch,
                "Streaming SHA-256 digest did not match signed manifest",
            )));
        }

        // Re-verify from the same locked file handle (defeats TOCTOU) + verify Ed25519 signature & version binding
        let verified_sha = verify_artifact_handle_cryptography(
            &mut file,
            asset.size,
            &expected_sha,
            &asset.signature,
            pubkey_b64,
            version,
        )?;

        // Gate 4 + Gate 5: Safe unpack + OS codesign / PE header verification
        let extracted_bundle_path = if cfg!(target_os = "macos") {
            let extract_dir = staging_run_dir.join("extracted");
            let bundle = extract_tar_gz_bundle_safely(&mut file, &extract_dir, "Yggit.app")?;
            verify_os_binary_integrity(&bundle)?;
            Some(bundle)
        } else {
            verify_os_binary_integrity(&archive_path)?;
            None
        };

        Ok(VerifiedStagedUpdate {
            version: version.trim().trim_start_matches('v').to_string(),
            sha256: verified_sha,
            size: asset.size,
            staging_run_dir: staging_run_dir.clone(),
            verified_archive_path: archive_path,
            extracted_bundle_path,
        })
    })();

    if pipeline_result.is_err() {
        let _ = fs::remove_dir_all(&staging_run_dir);
    }

    pipeline_result
}
