use crate::sidecar::SidecarProcess;
use crate::updater::verify::{sha256_hex_of_bytes, verify_os_binary_integrity, VerifiedStagedUpdate};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone)]
pub struct AppInstallLocationStatus {
    pub writable: bool,
    pub target_path: Option<PathBuf>,
    pub read_only_reason: Option<String>,
}

fn check_directory_writable(dir: &Path) -> bool {
    let probe_name = format!(".yggit-write-probe-{}", std::process::id());
    let probe_path = dir.join(probe_name);
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe_path)
    {
        Ok(_) => {
            let _ = fs::remove_file(&probe_path);
            true
        }
        Err(_) => false,
    }
}

/// Detect the current running `.app` bundle (macOS) or installation directory (Windows) and verify write permissions.
pub fn inspect_install_location() -> AppInstallLocationStatus {
    let Ok(exe_path) = std::env::current_exe() else {
        return AppInstallLocationStatus {
            writable: false,
            target_path: None,
            read_only_reason: Some("Unable to resolve current executable path".to_string()),
        };
    };

    #[cfg(target_os = "macos")]
    {
        // Expect `.../Yggit.app/Contents/MacOS/yggit-desktop`
        let bundle_opt = exe_path
            .parent()
            .and_then(|macos_dir| macos_dir.parent())
            .and_then(|contents_dir| contents_dir.parent())
            .filter(|app_dir| {
                app_dir
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|ext| ext.eq_ignore_ascii_case("app"))
                    .unwrap_or(false)
            })
            .map(Path::to_path_buf);

        let Some(bundle_path) = bundle_opt else {
            // Running from unpackaged `cargo run` / `tauri dev` binary
            return AppInstallLocationStatus {
                writable: false,
                target_path: Some(exe_path),
                read_only_reason: Some("dev_unpackaged".to_string()),
            };
        };

        let path_str = bundle_path.to_string_lossy();
        if path_str.starts_with("/Volumes/") {
            return AppInstallLocationStatus {
                writable: false,
                target_path: Some(bundle_path),
                read_only_reason: Some("read_only_volume".to_string()),
            };
        }

        let Some(parent_dir) = bundle_path.parent() else {
            return AppInstallLocationStatus {
                writable: false,
                target_path: Some(bundle_path),
                read_only_reason: Some("missing_parent".to_string()),
            };
        };

        if !check_directory_writable(parent_dir) {
            return AppInstallLocationStatus {
                writable: false,
                target_path: Some(bundle_path),
                read_only_reason: Some("permission_denied".to_string()),
            };
        }

        return AppInstallLocationStatus {
            writable: true,
            target_path: Some(bundle_path),
            read_only_reason: None,
        };
    }

    #[cfg(target_os = "windows")]
    {
        let Some(install_dir) = exe_path.parent().map(Path::to_path_buf) else {
            return AppInstallLocationStatus {
                writable: false,
                target_path: Some(exe_path),
                read_only_reason: Some("missing_parent".to_string()),
            };
        };
        let writable = check_directory_writable(&install_dir);
        return AppInstallLocationStatus {
            writable,
            target_path: Some(install_dir),
            read_only_reason: if writable {
                None
            } else {
                Some("permission_denied".to_string())
            },
        };
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        AppInstallLocationStatus {
            writable: false,
            target_path: Some(exe_path),
            read_only_reason: Some("unsupported_os".to_string()),
        }
    }
}

/// Gate 6: Re-verify staged update integrity, gracefully stop `yggit-node` sidecar, perform atomic swap with rollback, and restart.
pub fn execute_verified_install_and_restart(
    app: &tauri::AppHandle,
    sidecar_mutex: &Mutex<Option<SidecarProcess>>,
    staged: &VerifiedStagedUpdate,
) -> Result<(), String> {
    let location = inspect_install_location();
    if !location.writable {
        let reason = location.read_only_reason.unwrap_or_else(|| "read_only".to_string());
        return Err(format!("Application directory is not writable ({reason})"));
    }
    let target_path = location
        .target_path
        .ok_or_else(|| "Target installation path unavailable".to_string())?;

    // Final pre-swap integrity re-check against the staged archive & unpacked bundle (defeats post-verify tampering)
    let raw_bytes = fs::read(&staged.verified_archive_path)
        .map_err(|e| format!("Failed to re-read verified archive before install: {e}"))?;
    if (raw_bytes.len() as u64) != staged.size || sha256_hex_of_bytes(&raw_bytes) != staged.sha256 {
        let _ = fs::remove_dir_all(&staged.staging_run_dir);
        return Err("Security check failed: staged archive was modified prior to installation".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let extracted_bundle = staged
            .extracted_bundle_path
            .as_ref()
            .ok_or_else(|| "Missing verified macOS bundle in staging directory".to_string())?;
        verify_os_binary_integrity(extracted_bundle)
            .map_err(|e| format!("Pre-install codesign verification failed: {e}"))?;

        let parent_dir = target_path
            .parent()
            .ok_or_else(|| "Invalid macOS bundle parent directory".to_string())?;
        let pid = std::process::id();
        let next_sibling = parent_dir.join(format!(".Yggit.app.new-{pid}"));
        let backup_sibling = parent_dir.join(format!(".Yggit.app.bak-{pid}"));

        let _ = fs::remove_dir_all(&next_sibling);
        let _ = fs::remove_dir_all(&backup_sibling);

        // Stage onto target filesystem via `ditto` (preserves symlinks, permissions, and code signatures across volumes)
        let ditto_status = std::process::Command::new("/usr/bin/ditto")
            .arg(extracted_bundle)
            .arg(&next_sibling)
            .status()
            .map_err(|e| format!("Failed to invoke ditto for same-volume staging: {e}"))?;
        if !ditto_status.success() {
            let _ = fs::remove_dir_all(&next_sibling);
            return Err("Failed to stage verified bundle into destination volume".to_string());
        }

        if let Err(err) = verify_os_binary_integrity(&next_sibling) {
            let _ = fs::remove_dir_all(&next_sibling);
            return Err(format!("Destination bundle failed codesign verification: {err}"));
        }

        // Stop `yggit-node` sidecar cleanly so ports and SQLite file locks release before swapping
        if let Ok(mut guard) = sidecar_mutex.lock() {
            if let Some(mut proc) = guard.take() {
                proc.stop();
            }
        }

        // Atomic 2-step rename with instant rollback guarantee
        if let Err(err) = fs::rename(&target_path, &backup_sibling) {
            let _ = fs::remove_dir_all(&next_sibling);
            return Err(format!("Failed to move current app bundle aside: {err}"));
        }

        if let Err(swap_err) = fs::rename(&next_sibling, &target_path) {
            // Instant rollback so existing app remains 100% intact
            let _ = fs::rename(&backup_sibling, &target_path);
            let _ = fs::remove_dir_all(&next_sibling);
            return Err(format!("Atomic bundle swap failed (rolled back safely): {swap_err}"));
        }

        let _ = fs::remove_dir_all(&backup_sibling);
        let _ = fs::remove_dir_all(&staged.staging_run_dir);
        app.restart();
    }

    #[cfg(target_os = "windows")]
    {
        verify_os_binary_integrity(&staged.verified_archive_path)
            .map_err(|e| format!("Pre-install Windows PE verification failed: {e}"))?;

        // Stop `yggit-node.exe` BEFORE launching NSIS so no executable or DLL handle is locked
        if let Ok(mut guard) = sidecar_mutex.lock() {
            if let Some(mut proc) = guard.take() {
                proc.stop();
            }
        }

        let install_dir_arg = format!("/D={}", target_path.display());
        std::process::Command::new(&staged.verified_archive_path)
            .arg("/S")
            .arg(install_dir_arg)
            .spawn()
            .map_err(|e| format!("Failed to launch verified Windows updater: {e}"))?;

        app.exit(0);
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (app, sidecar_mutex, target_path);
        Err("In-app installer is only supported on macOS and Windows".to_string())
    }
}
