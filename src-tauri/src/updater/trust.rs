use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use url::Url;

/// Compile-time pinned Ed25519 (Minisign) public key for official Yggit desktop releases.
/// Never overridden by runtime environment variables, local config files, or IPC arguments.
pub const UPDATER_PUBLIC_KEY_BASE64: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEYxRDg0N0E1MTZCRjcxNjEKUldSaGNiOFdwVWZZOFQxOGZRTmZVOGU5cWNvM2F5NnRWK0RDS1lMQVhLSkw0VEJFeXNuSStUU3gK";

/// Official HTTPS release manifest endpoints.
pub const MANIFEST_ENDPOINT: &str =
    "https://github.com/DavidKk/yggit/releases/latest/download/latest.json";
pub const MANIFEST_SIG_ENDPOINT: &str =
    "https://github.com/DavidKk/yggit/releases/latest/download/latest.json.sig";

/// Strict allowlist of HTTPS hosts permitted during manifest and artifact download (including all redirect hops).
pub const ALLOWED_UPDATE_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

pub const REQUIRED_INITIAL_PATH_PREFIX: &str = "/DavidKk/yggit/releases/";
pub const MIN_ARTIFACT_BYTES: u64 = 1_048_576; // 1 MiB minimum sanity floor
pub const MAX_ARTIFACT_BYTES: u64 = 524_288_000; // 500 MiB hard ceiling
pub const MAX_MANIFEST_BYTES: u64 = 262_144; // 256 KiB
pub const MAX_SIGNATURE_BYTES: u64 = 8_192; // 8 KiB

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SecurityViolationCode {
    InsecureScheme,
    UntrustedHost,
    InvalidUrl,
    ManifestSignatureInvalid,
    ManifestMalformed,
    DowngradeRejected,
    SizeOutOfBounds,
    HashMismatch,
    ArtifactSignatureInvalid,
    SignedVersionMismatch,
    ArchiveTraversal,
    SymlinkEscape,
    OsCodesignInvalid,
}

#[derive(Debug, Clone)]
pub struct UpdateSecurityError {
    pub code: SecurityViolationCode,
    pub message: String,
}

impl UpdateSecurityError {
    pub fn new(code: SecurityViolationCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for UpdateSecurityError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePlatformAsset {
    pub url: String,
    pub size: u64,
    pub sha256: String,
    pub signature: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedUpdateManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub version: String,
    #[serde(default)]
    pub pub_date: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    pub platforms: HashMap<String, UpdatePlatformAsset>,
}

fn default_schema_version() -> u32 {
    1
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VersionDisposition {
    UpToDate,
    UpgradeAvailable,
}

pub fn current_platform_key() -> Option<&'static str> {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some("darwin-aarch64")
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Some("darwin-x86_64")
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        Some("windows-x86_64")
    } else {
        None
    }
}

/// Gate 1: Validate that a download or redirect URL uses strict HTTPS on an allowlisted official host.
pub fn validate_update_url(raw_url: &str, require_repo_prefix: bool) -> Result<Url, UpdateSecurityError> {
    let parsed = Url::parse(raw_url.trim())
        .map_err(|e| UpdateSecurityError::new(SecurityViolationCode::InvalidUrl, format!("Malformed URL: {e}")))?;

    if parsed.scheme() != "https" {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::InsecureScheme,
            format!("Refusing non-HTTPS update URL scheme '{}'", parsed.scheme()),
        ));
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::InvalidUrl,
            "Refusing update URL containing embedded credentials",
        ));
    }

    if let Some(port) = parsed.port() {
        if port != 443 {
            return Err(UpdateSecurityError::new(
                SecurityViolationCode::UntrustedHost,
                format!("Refusing non-standard HTTPS port {port}"),
            ));
        }
    }

    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .ok_or_else(|| UpdateSecurityError::new(SecurityViolationCode::InvalidUrl, "Missing URL host"))?;

    if !ALLOWED_UPDATE_HOSTS.contains(&host.as_str()) {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::UntrustedHost,
            format!("Host '{host}' is not in the official update allowlist"),
        ));
    }

    if require_repo_prefix && host == "github.com" && !parsed.path().starts_with(REQUIRED_INITIAL_PATH_PREFIX) {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::UntrustedHost,
            format!("GitHub path '{}' is outside official repository releases", parsed.path()),
        ));
    }

    Ok(parsed)
}

/// Gate 2a: Enforce monotonic SemVer progression (rejects rollback / downgrade replay attacks).
pub fn evaluate_version_progression(
    current_raw: &str,
    remote_raw: &str,
) -> Result<VersionDisposition, UpdateSecurityError> {
    let clean_current = current_raw.trim().trim_start_matches('v');
    let clean_remote = remote_raw.trim().trim_start_matches('v');

    let current = Version::parse(clean_current).map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::ManifestMalformed,
            format!("Invalid compiled app version '{current_raw}': {e}"),
        )
    })?;
    let remote = Version::parse(clean_remote).map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::ManifestMalformed,
            format!("Invalid manifest version '{remote_raw}': {e}"),
        )
    })?;

    if remote < current {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::DowngradeRejected,
            format!("Refusing downgrade from current v{current} to older v{remote}"),
        ));
    }
    if remote == current {
        return Ok(VersionDisposition::UpToDate);
    }
    Ok(VersionDisposition::UpgradeAvailable)
}

pub fn normalize_sha256_hex(raw: &str) -> Result<String, UpdateSecurityError> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.len() != 64 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::ManifestMalformed,
            "Invalid SHA-256 hex digest in update manifest",
        ));
    }
    Ok(trimmed)
}

fn decode_minisign_text(raw_sig_b64_or_text: &str) -> Result<String, String> {
    let trimmed = raw_sig_b64_or_text.trim();
    if trimmed.starts_with("untrusted comment:") {
        return Ok(trimmed.to_string());
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(trimmed)
        .map_err(|e| format!("Base64 signature decode failed: {e}"))?;
    String::from_utf8(decoded).map_err(|e| format!("Signature UTF-8 decode failed: {e}"))
}

pub fn decode_minisign_pubkey(pubkey_b64_or_box: &str) -> Result<PublicKey, String> {
    let trimmed = pubkey_b64_or_box.trim();
    if trimmed.starts_with("untrusted comment:") {
        return PublicKey::decode(trimmed).map_err(|e| format!("Invalid Minisign public key box: {e}"));
    }
    if let Ok(decoded_bytes) = base64::engine::general_purpose::STANDARD.decode(trimmed) {
        if let Ok(box_str) = String::from_utf8(decoded_bytes) {
            if box_str.trim_start().starts_with("untrusted comment:") {
                return PublicKey::decode(box_str.trim())
                    .map_err(|e| format!("Invalid base64-wrapped Minisign public key box: {e}"));
            }
        }
    }
    PublicKey::from_base64(trimmed).map_err(|e| format!("Invalid Minisign public key base64: {e}"))
}

/// Verify an Ed25519 Minisign signature (compatible with `tauri signer sign`) against `payload`.
/// Also enforces signed `--app-version` binding when present in the signature's trusted comment.
pub fn verify_minisign_signature(
    payload: &[u8],
    raw_sig_b64_or_text: &str,
    pubkey_b64: &str,
    expected_version: Option<&str>,
    violation_code: SecurityViolationCode,
) -> Result<(), UpdateSecurityError> {
    let pubkey = decode_minisign_pubkey(pubkey_b64).map_err(|e| {
        UpdateSecurityError::new(
            violation_code.clone(),
            format!("Failed to decode pinned updater public key: {e}"),
        )
    })?;

    let sig_text = decode_minisign_text(raw_sig_b64_or_text)
        .map_err(|e| UpdateSecurityError::new(violation_code.clone(), e))?;
    let signature = Signature::decode(&sig_text).map_err(|e| {
        UpdateSecurityError::new(violation_code.clone(), format!("Invalid Minisign signature format: {e}"))
    })?;

    pubkey.verify(payload, &signature, false).map_err(|e| {
        UpdateSecurityError::new(
            violation_code,
            format!("Cryptographic Ed25519 signature verification failed: {e}"),
        )
    })?;

    if let Some(expected_ver) = expected_version {
        let expected_clean = expected_ver.trim().trim_start_matches('v');
        let trusted = signature.trusted_comment();
        for token in trusted.split('\t').flat_map(|part| part.split_whitespace()) {
            if let Some(signed_ver) = token.strip_prefix("version:") {
                let signed_clean = signed_ver.trim().trim_start_matches('v');
                if signed_clean != expected_clean {
                    return Err(UpdateSecurityError::new(
                        SecurityViolationCode::SignedVersionMismatch,
                        format!(
                            "Signature trusted comment version '{signed_clean}' does not match manifest version '{expected_clean}'"
                        ),
                    ));
                }
            }
        }
    }

    Ok(())
}

/// Gate 2b: Verify `latest.json.sig` BEFORE parsing JSON, then validate version progression and platform asset invariants.
pub fn verify_and_parse_manifest(
    manifest_bytes: &[u8],
    manifest_sig: &str,
    pubkey_b64: &str,
    current_version: &str,
    platform_key: &str,
) -> Result<(VersionDisposition, SignedUpdateManifest, Option<UpdatePlatformAsset>), UpdateSecurityError> {
    verify_minisign_signature(
        manifest_bytes,
        manifest_sig,
        pubkey_b64,
        None,
        SecurityViolationCode::ManifestSignatureInvalid,
    )?;

    let manifest: SignedUpdateManifest = serde_json::from_slice(manifest_bytes).map_err(|e| {
        UpdateSecurityError::new(
            SecurityViolationCode::ManifestMalformed,
            format!("Signed manifest JSON is malformed: {e}"),
        )
    })?;

    let disposition = evaluate_version_progression(current_version, &manifest.version)?;
    if disposition == VersionDisposition::UpToDate {
        return Ok((disposition, manifest, None));
    }

    let Some(mut asset) = manifest.platforms.get(platform_key).cloned() else {
        return Ok((VersionDisposition::UpToDate, manifest, None));
    };

    validate_update_url(&asset.url, true)?;
    if asset.size < MIN_ARTIFACT_BYTES || asset.size > MAX_ARTIFACT_BYTES {
        return Err(UpdateSecurityError::new(
            SecurityViolationCode::SizeOutOfBounds,
            format!("Manifest artifact size {} is outside safe bounds", asset.size),
        ));
    }
    asset.sha256 = normalize_sha256_hex(&asset.sha256)?;

    Ok((disposition, manifest, Some(asset)))
}
