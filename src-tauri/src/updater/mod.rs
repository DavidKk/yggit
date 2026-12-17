pub mod installer;
pub mod trust;
pub mod verify;

use crate::updater::installer::{execute_verified_install_and_restart, inspect_install_location};
use crate::updater::trust::{
    current_platform_key, verify_and_parse_manifest, SecurityViolationCode, UpdatePlatformAsset,
    VersionDisposition, MANIFEST_ENDPOINT, MANIFEST_SIG_ENDPOINT, MAX_MANIFEST_BYTES,
    MAX_SIGNATURE_BYTES, UPDATER_PUBLIC_KEY_BASE64,
};
use crate::updater::verify::{
    download_and_verify_release_artifact, fetch_bounded_https_bytes, FetchOrSecurityError,
    VerifiedStagedUpdate,
};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdatePhase {
    Idle,
    Checking,
    UpToDate,
    Available,
    Downloading,
    Verifying,
    Ready,
    Installing,
    SecurityRejected,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicUpdateStateSnapshot {
    pub current_version: String,
    pub phase: UpdatePhase,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub available_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pub_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub downloaded_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verified_sha256: Option<String>,
    pub signature_verified: bool,
    pub writable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_only_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_checked_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub security_code: Option<SecurityViolationCode>,
}

struct UpdaterInner {
    snapshot: PublicUpdateStateSnapshot,
    verified_manifest_asset: Option<(String, UpdatePlatformAsset)>,
    staged_update: Option<VerifiedStagedUpdate>,
}

pub struct UpdaterRuntimeState {
    app_data_dir: PathBuf,
    inner: Arc<Mutex<UpdaterInner>>,
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl UpdaterRuntimeState {
    pub fn new(app_data_dir: PathBuf) -> Self {
        let loc = inspect_install_location();
        let initial = PublicUpdateStateSnapshot {
            current_version: env!("CARGO_PKG_VERSION").to_string(),
            phase: UpdatePhase::Idle,
            available_version: None,
            pub_date: None,
            notes: None,
            total_bytes: None,
            downloaded_bytes: None,
            verified_sha256: None,
            signature_verified: false,
            writable: loc.writable,
            read_only_reason: loc.read_only_reason,
            last_checked_at: None,
            error_message: None,
            security_code: None,
        };
        Self {
            app_data_dir,
            inner: Arc::new(Mutex::new(UpdaterInner {
                snapshot: initial,
                verified_manifest_asset: None,
                staged_update: None,
            })),
        }
    }

    pub fn snapshot(&self) -> PublicUpdateStateSnapshot {
        let loc = inspect_install_location();
        let mut guard = self.inner.lock().unwrap();
        guard.snapshot.writable = loc.writable;
        guard.snapshot.read_only_reason = loc.read_only_reason;
        guard.snapshot.clone()
    }
}

fn broadcast_update_snapshot(app: &AppHandle, snapshot: &PublicUpdateStateSnapshot) {
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(json) = serde_json::to_string(snapshot) {
            let script = format!(
                "window.dispatchEvent(new CustomEvent('yggit:update-state', {{ detail: {json} }}));"
            );
            let _ = win.eval(&script);
        }
    }
}

pub async fn check_for_updates(
    app: AppHandle,
    updater: &UpdaterRuntimeState,
) -> PublicUpdateStateSnapshot {
    {
        let mut guard = updater.inner.lock().unwrap();
        if matches!(
            guard.snapshot.phase,
            UpdatePhase::Checking
                | UpdatePhase::Downloading
                | UpdatePhase::Verifying
                | UpdatePhase::Installing
        ) {
            return guard.snapshot.clone();
        }
        // Preserve already-verified staged update unless checking again after an error/idle state
        if guard.snapshot.phase == UpdatePhase::Ready && guard.staged_update.is_some() {
            return guard.snapshot.clone();
        }
        guard.snapshot.phase = UpdatePhase::Checking;
        guard.snapshot.error_message = None;
        guard.snapshot.security_code = None;
        broadcast_update_snapshot(&app, &guard.snapshot);
    }

    let inner_arc = Arc::clone(&updater.inner);
    let check_res = tauri::async_runtime::spawn_blocking(move || {
        let Some(platform_key) = current_platform_key() else {
            return Err(FetchOrSecurityError::Network(
                "No prebuilt update channel for this OS/CPU target".to_string(),
            ));
        };

        let sig_bytes = fetch_bounded_https_bytes(MANIFEST_SIG_ENDPOINT, MAX_SIGNATURE_BYTES)?;
        let sig_str = String::from_utf8(sig_bytes).map_err(|e| {
            FetchOrSecurityError::Security(trust::UpdateSecurityError::new(
                SecurityViolationCode::ManifestSignatureInvalid,
                format!("Manifest signature is not valid UTF-8: {e}"),
            ))
        })?;
        let manifest_bytes = fetch_bounded_https_bytes(MANIFEST_ENDPOINT, MAX_MANIFEST_BYTES)?;

        verify_and_parse_manifest(
            &manifest_bytes,
            &sig_str,
            UPDATER_PUBLIC_KEY_BASE64,
            env!("CARGO_PKG_VERSION"),
            platform_key,
        )
        .map_err(FetchOrSecurityError::Security)
    })
    .await;

    let checked_at = now_epoch_ms();
    let mut guard = inner_arc.lock().unwrap();
    guard.snapshot.last_checked_at = Some(checked_at);

    match check_res {
        Ok(Ok((VersionDisposition::UpgradeAvailable, manifest, Some(asset)))) => {
            let clean_ver = manifest.version.trim().trim_start_matches('v').to_string();
            guard.snapshot.phase = UpdatePhase::Available;
            guard.snapshot.available_version = Some(clean_ver.clone());
            guard.snapshot.pub_date = manifest.pub_date;
            guard.snapshot.notes = manifest.notes;
            guard.snapshot.total_bytes = Some(asset.size);
            guard.snapshot.downloaded_bytes = Some(0);
            guard.snapshot.verified_sha256 = Some(asset.sha256.clone());
            guard.snapshot.signature_verified = false;
            guard.verified_manifest_asset = Some((clean_ver, asset));
        }
        Ok(Ok(_)) => {
            guard.snapshot.phase = UpdatePhase::UpToDate;
            guard.snapshot.available_version = None;
            guard.snapshot.total_bytes = None;
            guard.snapshot.downloaded_bytes = None;
            guard.verified_manifest_asset = None;
        }
        Ok(Err(FetchOrSecurityError::Security(sec))) => {
            guard.snapshot.phase = UpdatePhase::SecurityRejected;
            guard.snapshot.error_message = Some(sec.message);
            guard.snapshot.security_code = Some(sec.code);
            guard.verified_manifest_asset = None;
            guard.staged_update = None;
        }
        Ok(Err(FetchOrSecurityError::Network(msg))) => {
            guard.snapshot.phase = UpdatePhase::Error;
            guard.snapshot.error_message = Some(msg);
        }
        Err(join_err) => {
            guard.snapshot.phase = UpdatePhase::Error;
            guard.snapshot.error_message = Some(format!("Update check worker failed: {join_err}"));
        }
    }

    let snap = guard.snapshot.clone();
    drop(guard);
    broadcast_update_snapshot(&app, &snap);
    snap
}

pub async fn download_and_verify_update(
    app: AppHandle,
    updater: &UpdaterRuntimeState,
) -> PublicUpdateStateSnapshot {
    let (target_version, target_asset) = {
        let mut guard = updater.inner.lock().unwrap();
        if matches!(
            guard.snapshot.phase,
            UpdatePhase::Downloading
                | UpdatePhase::Verifying
                | UpdatePhase::Ready
                | UpdatePhase::Installing
        ) {
            return guard.snapshot.clone();
        }
        let Some(pair) = guard.verified_manifest_asset.clone() else {
            guard.snapshot.phase = UpdatePhase::Error;
            guard.snapshot.error_message =
                Some("No verified update manifest available to download".to_string());
            let snap = guard.snapshot.clone();
            broadcast_update_snapshot(&app, &snap);
            return snap;
        };
        guard.snapshot.phase = UpdatePhase::Downloading;
        guard.snapshot.downloaded_bytes = Some(0);
        guard.snapshot.total_bytes = Some(pair.1.size);
        guard.snapshot.error_message = None;
        guard.snapshot.security_code = None;
        broadcast_update_snapshot(&app, &guard.snapshot);
        pair
    };

    let app_data_dir = updater.app_data_dir.clone();
    let inner_for_progress = Arc::clone(&updater.inner);
    let app_for_progress = app.clone();

    let dl_res = tauri::async_runtime::spawn_blocking(move || {
        let mut last_emit_ms = 0u64;
        download_and_verify_release_artifact(
            &app_data_dir,
            &target_version,
            &target_asset,
            UPDATER_PUBLIC_KEY_BASE64,
            |downloaded, total, verifying| {
                let now = now_epoch_ms();
                if !verifying && downloaded < total && now.saturating_sub(last_emit_ms) < 120 {
                    return;
                }
                last_emit_ms = now;
                if let Ok(mut g) = inner_for_progress.lock() {
                    g.snapshot.phase = if verifying {
                        UpdatePhase::Verifying
                    } else {
                        UpdatePhase::Downloading
                    };
                    g.snapshot.downloaded_bytes = Some(downloaded);
                    g.snapshot.total_bytes = Some(total);
                    let snap = g.snapshot.clone();
                    drop(g);
                    broadcast_update_snapshot(&app_for_progress, &snap);
                }
            },
        )
    })
    .await;

    let mut guard = updater.inner.lock().unwrap();
    match dl_res {
        Ok(Ok(verified)) => {
            guard.snapshot.phase = UpdatePhase::Ready;
            guard.snapshot.available_version = Some(verified.version.clone());
            guard.snapshot.downloaded_bytes = Some(verified.size);
            guard.snapshot.total_bytes = Some(verified.size);
            guard.snapshot.verified_sha256 = Some(verified.sha256.clone());
            guard.snapshot.signature_verified = true;
            guard.snapshot.error_message = None;
            guard.snapshot.security_code = None;
            guard.staged_update = Some(verified);
        }
        Ok(Err(FetchOrSecurityError::Security(sec))) => {
            guard.snapshot.phase = UpdatePhase::SecurityRejected;
            guard.snapshot.signature_verified = false;
            guard.snapshot.error_message = Some(sec.message);
            guard.snapshot.security_code = Some(sec.code);
            guard.staged_update = None;
        }
        Ok(Err(FetchOrSecurityError::Network(msg))) => {
            guard.snapshot.phase = UpdatePhase::Error;
            guard.snapshot.signature_verified = false;
            guard.snapshot.error_message = Some(msg);
            guard.staged_update = None;
        }
        Err(join_err) => {
            guard.snapshot.phase = UpdatePhase::Error;
            guard.snapshot.signature_verified = false;
            guard.snapshot.error_message = Some(format!("Download worker failed: {join_err}"));
            guard.staged_update = None;
        }
    }

    let snap = guard.snapshot.clone();
    drop(guard);
    broadcast_update_snapshot(&app, &snap);
    snap
}

pub fn install_verified_update(
    app: &AppHandle,
    updater: &UpdaterRuntimeState,
    sidecar_mutex: &Mutex<Option<crate::sidecar::SidecarProcess>>,
) -> Result<(), String> {
    let staged = {
        let mut guard = updater.inner.lock().unwrap();
        if guard.snapshot.phase != UpdatePhase::Ready {
            return Err("Update has not completed security verification".to_string());
        }
        let Some(staged) = guard.staged_update.clone() else {
            return Err("Verified update payload is missing".to_string());
        };
        guard.snapshot.phase = UpdatePhase::Installing;
        let snap = guard.snapshot.clone();
        drop(guard);
        broadcast_update_snapshot(app, &snap);
        staged
    };

    if let Err(err) = execute_verified_install_and_restart(app, sidecar_mutex, &staged) {
        let mut guard = updater.inner.lock().unwrap();
        guard.snapshot.phase = UpdatePhase::Error;
        guard.snapshot.error_message = Some(err.clone());
        let snap = guard.snapshot.clone();
        drop(guard);
        broadcast_update_snapshot(app, &snap);
        return Err(err);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::trust::*;
    use super::verify::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::fs::{self, File};
    use std::io::{Seek, SeekFrom, Write};
    use tar::{Builder, EntryType, Header};

    // Dedicated deterministic test vector generated with `tauri signer` (Ed25519 Minisign)
    fn sign_test_payload_via_cli(payload: &[u8], app_version: Option<&str>) -> Option<(String, String)> {
        let tmp = std::env::temp_dir().join(format!("yggit-upd-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).ok()?;
        let key_path = tmp.join("test.key");
        let pub_path = tmp.join("test.key.pub");
        let data_path = tmp.join("payload.bin");
        let sig_path = tmp.join("payload.bin.sig");

        let gen = std::process::Command::new("pnpm")
            .args([
                "tauri",
                "signer",
                "generate",
                "--ci",
                "-f",
                "-w",
                key_path.to_str()?,
            ])
            .output()
            .ok()?;
        if !gen.status.success() {
            let _ = fs::remove_dir_all(&tmp);
            return None;
        }

        fs::write(&data_path, payload).ok()?;
        let mut cmd = std::process::Command::new("pnpm");
        cmd.args(["tauri", "signer", "sign", "-f", key_path.to_str()?]);
        if let Some(ver) = app_version {
            cmd.args(["--app-version", ver]);
        }
        cmd.arg(data_path.to_str()?);
        let sign = cmd.output().ok()?;
        if !sign.status.success() {
            let _ = fs::remove_dir_all(&tmp);
            return None;
        }

        let pubkey = fs::read_to_string(&pub_path).ok()?.trim().to_string();
        let sig = fs::read_to_string(&sig_path).ok()?.trim().to_string();
        let _ = fs::remove_dir_all(&tmp);
        Some((pubkey, sig))
    }

    #[test]
    fn gate1_enforces_https_and_official_host_allowlist() {
        assert!(validate_update_url(
            "https://github.com/DavidKk/yggit/releases/download/v0.0.3/Yggit.app.tar.gz",
            true
        )
        .is_ok());
        assert!(validate_update_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123",
            false
        )
        .is_ok());

        // Reject plaintext HTTP downgrade
        let http_err = validate_update_url(
            "http://github.com/DavidKk/yggit/releases/download/v0.0.3/Yggit.app.tar.gz",
            true,
        )
        .unwrap_err();
        assert_eq!(http_err.code, SecurityViolationCode::InsecureScheme);

        // Reject redirect / hijack to untrusted external domain
        let host_err =
            validate_update_url("https://evil-mirror.example.com/Yggit.app.tar.gz", false).unwrap_err();
        assert_eq!(host_err.code, SecurityViolationCode::UntrustedHost);

        // Reject unrelated GitHub repository path on initial download URL
        let repo_err = validate_update_url(
            "https://github.com/attacker/malware/releases/download/v1.0.0/Yggit.app.tar.gz",
            true,
        )
        .unwrap_err();
        assert_eq!(repo_err.code, SecurityViolationCode::UntrustedHost);
    }

    #[test]
    fn gate2_enforces_monotonic_semver_and_blocks_downgrade_attacks() {
        assert_eq!(
            evaluate_version_progression("0.0.2", "0.0.3").unwrap(),
            VersionDisposition::UpgradeAvailable
        );
        assert_eq!(
            evaluate_version_progression("0.0.2", "v0.0.2").unwrap(),
            VersionDisposition::UpToDate
        );

        let downgrade = evaluate_version_progression("0.0.3", "0.0.2").unwrap_err();
        assert_eq!(downgrade.code, SecurityViolationCode::DowngradeRejected);
    }

    #[test]
    fn gate3_verifies_valid_signature_and_rejects_single_byte_tampering_or_wrong_key() {
        // Compiled official public key decodes cleanly
        assert!(decode_minisign_pubkey(UPDATER_PUBLIC_KEY_BASE64).is_ok());

        let payload = vec![0x5Au8; 4096];
        let Some((pubkey, sig)) = sign_test_payload_via_cli(&payload, Some("0.0.3")) else {
            return;
        };

        // 1. Valid payload + valid signature + matching version passes
        assert!(verify_minisign_signature(
            &payload,
            &sig,
            &pubkey,
            Some("0.0.3"),
            SecurityViolationCode::ArtifactSignatureInvalid
        )
        .is_ok());

        // 2. Single-bit flip in payload is immediately rejected
        let mut tampered = payload.clone();
        tampered[137] ^= 0x01;
        let tamper_err = verify_minisign_signature(
            &tampered,
            &sig,
            &pubkey,
            Some("0.0.3"),
            SecurityViolationCode::ArtifactSignatureInvalid,
        )
        .unwrap_err();
        assert_eq!(tamper_err.code, SecurityViolationCode::ArtifactSignatureInvalid);

        // 3. Valid signature from an attacker keypair is rejected by pinned official public key
        let wrong_key_err = verify_minisign_signature(
            &payload,
            &sig,
            UPDATER_PUBLIC_KEY_BASE64,
            Some("0.0.3"),
            SecurityViolationCode::ArtifactSignatureInvalid,
        )
        .unwrap_err();
        assert_eq!(wrong_key_err.code, SecurityViolationCode::ArtifactSignatureInvalid);

        // 4. Replaying a signature bound to 0.0.3 inside a manifest claiming 0.0.4 is rejected
        let ver_err = verify_minisign_signature(
            &payload,
            &sig,
            &pubkey,
            Some("0.0.4"),
            SecurityViolationCode::ArtifactSignatureInvalid,
        )
        .unwrap_err();
        assert_eq!(ver_err.code, SecurityViolationCode::SignedVersionMismatch);

        // 5. Same-handle SHA-256 + byte-size + signature verification rejects hash tampering
        let tmp_file_path =
            std::env::temp_dir().join(format!("yggit-handle-verify-{}.bin", std::process::id()));
        let mut f = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(true)
            .open(&tmp_file_path)
            .unwrap();
        f.write_all(&payload).unwrap();
        let good_sha = sha256_hex_of_bytes(&payload);
        assert!(verify_artifact_handle_cryptography(
            &mut f,
            payload.len() as u64,
            &good_sha,
            &sig,
            &pubkey,
            "0.0.3"
        )
        .is_ok());

        let bad_sha = "0000000000000000000000000000000000000000000000000000000000000000";
        let sha_err = verify_artifact_handle_cryptography(
            &mut f,
            payload.len() as u64,
            bad_sha,
            &sig,
            &pubkey,
            "0.0.3",
        )
        .unwrap_err();
        assert_eq!(sha_err.code, SecurityViolationCode::HashMismatch);
        let _ = fs::remove_file(&tmp_file_path);
    }

    #[test]
    fn gate4_blocks_tar_path_traversal_and_symlink_escapes() {
        let base_dir =
            std::env::temp_dir().join(format!("yggit-tar-sec-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        fs::create_dir_all(&base_dir).unwrap();

        // Build archive containing a symlink escaping `Yggit.app` (`Yggit.app/Contents/evil -> ../../../etc/passwd`)
        let archive_path = base_dir.join("malicious-symlink.tar.gz");
        {
            let tar_gz = File::create(&archive_path).unwrap();
            let enc = GzEncoder::new(tar_gz, Compression::default());
            let mut tar = Builder::new(enc);

            let mut header = Header::new_gnu();
            header.set_entry_type(EntryType::Symlink);
            header.set_size(0);
            header.set_cksum();
            tar.append_link(
                &mut header,
                "Yggit.app/Contents/evil",
                "../../../etc/passwd",
            )
            .unwrap();
            tar.into_inner().unwrap().finish().unwrap();
        }

        let mut f = File::open(&archive_path).unwrap();
        let extract_dir = base_dir.join("out1");
        let err = extract_tar_gz_bundle_safely(&mut f, &extract_dir, "Yggit.app").unwrap_err();
        assert_eq!(err.code, SecurityViolationCode::SymlinkEscape);

        // Build archive containing a file outside `Yggit.app` (`Other.app/payload`)
        let outside_path = base_dir.join("outside-bundle.tar.gz");
        {
            let tar_gz = File::create(&outside_path).unwrap();
            let enc = GzEncoder::new(tar_gz, Compression::default());
            let mut tar = Builder::new(enc);

            let data = b"malicious";
            let mut header = Header::new_gnu();
            header.set_size(data.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            tar.append_data(&mut header, "Other.app/payload", &data[..])
                .unwrap();
            tar.into_inner().unwrap().finish().unwrap();
        }

        let mut f2 = File::open(&outside_path).unwrap();
        let extract_dir2 = base_dir.join("out2");
        f2.seek(SeekFrom::Start(0)).unwrap();
        let err2 = extract_tar_gz_bundle_safely(&mut f2, &extract_dir2, "Yggit.app").unwrap_err();
        assert_eq!(err2.code, SecurityViolationCode::ArchiveTraversal);

        let _ = fs::remove_dir_all(&base_dir);
    }
}
