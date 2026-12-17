use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const PATH_START_MARKER: &str = "__YGGIT_PATH_START__";
pub const PATH_END_MARKER: &str = "__YGGIT_PATH_END__";

/// Extract delimited login-shell PATH output while ignoring noisy shell startup banners.
pub fn extract_marked_path(stdout: &str) -> Option<String> {
    let start = stdout.find(PATH_START_MARKER)?;
    let content_start = start + PATH_START_MARKER.len();
    let end_rel = stdout[content_start..].find(PATH_END_MARKER)?;
    let slice = stdout[content_start..content_start + end_rel].trim();
    if slice.is_empty() {
        None
    } else {
        Some(slice.to_string())
    }
}

fn standard_unix_fallbacks() -> Vec<String> {
    let mut dirs = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        let trimmed = home.trim();
        if !trimmed.is_empty() {
            for rel in [".local/bin", ".bun/bin", ".cargo/bin", ".volta/bin"] {
                dirs.push(format!("{trimmed}/{rel}"));
            }
        }
    }
    for sys in [
        "/opt/homebrew/bin",
        "/opt/homebrew/sbin",
        "/usr/local/bin",
        "/usr/local/sbin",
        "/usr/bin",
        "/bin",
        "/usr/sbin",
        "/sbin",
    ] {
        dirs.push(sys.to_string());
    }
    dirs
}

fn merge_colon_paths(groups: &[String]) -> String {
    let mut seen = HashSet::new();
    let mut merged = Vec::new();
    for group in groups {
        for raw in group.split(':') {
            let entry = raw.trim();
            if entry.is_empty() {
                continue;
            }
            if seen.insert(entry.to_string()) {
                merged.push(entry.to_string());
            }
        }
    }
    merged.join(":")
}

/// Hydrate `PATH` from the user's login shell on macOS/Linux GUI launches with a strict 2.5s timeout.
pub fn hydrate_login_shell_path() -> String {
    if cfg!(target_os = "windows") {
        return std::env::var("PATH").unwrap_or_default();
    }

    let shell_bin = std::env::var("SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if cfg!(target_os = "macos") {
                "/bin/zsh".to_string()
            } else {
                "/bin/sh".to_string()
            }
        });

    let mut shell_path = String::new();
    let prompt_cmd = format!("printf \"{PATH_START_MARKER}%s{PATH_END_MARKER}\" \"$PATH\"");
    if let Ok(mut child) = Command::new(&shell_bin)
        .args(["-ilc", &prompt_cmd])
        .env("DISABLE_AUTO_UPDATE", "true")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        let deadline = Instant::now() + Duration::from_millis(2500);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => {
                    if let Ok(output) = child.wait_with_output() {
                        let text = String::from_utf8_lossy(&output.stdout);
                        if let Some(extracted) = extract_marked_path(&text) {
                            shell_path = extracted;
                        }
                    }
                    break;
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(_) => break,
            }
        }
    }

    let current_path = std::env::var("PATH").unwrap_or_default();
    let fallbacks = standard_unix_fallbacks().join(":");
    let next_path = merge_colon_paths(&[shell_path, current_path, fallbacks]);
    std::env::set_var("PATH", &next_path);
    next_path
}

fn has_active_tcp_listener(port: u16) -> bool {
    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok()
}

pub fn is_port_available(port: u16, host: &str) -> bool {
    if port == 0 || has_active_tcp_listener(port) {
        return false;
    }
    TcpListener::bind((host, port)).is_ok()
}

/// Resolve `preferred_port` if free, otherwise scan nearby ports before falling back to an OS ephemeral port.
pub fn resolve_available_port(preferred_port: u16, host: &str) -> Result<u16, String> {
    let base = if preferred_port == 0 { 9009 } else { preferred_port };
    for offset in 0..=30u16 {
        if let Some(candidate) = base.checked_add(offset) {
            if is_port_available(candidate, host) {
                return Ok(candidate);
            }
        }
    }
    let listener = TcpListener::bind((host, 0)).map_err(|e| format!("Failed to allocate loopback port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read allocated port: {e}"))?
        .port();
    Ok(port)
}

/// Provision or read a 64-hex-character local access token inside `<data_dir>/access/token`.
pub fn ensure_access_token(data_dir: &Path) -> Result<String, String> {
    if let Ok(existing) = std::env::var("YGGIT_AUTH_TOKEN") {
        let trimmed = existing.trim();
        if trimmed.len() == 64 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok(trimmed.to_string());
        }
    }

    let access_dir: PathBuf = data_dir.join("access");
    fs::create_dir_all(&access_dir).map_err(|e| format!("Failed to create access token dir: {e}"))?;
    let token_file = access_dir.join("token");

    if token_file.exists() {
        if let Ok(raw) = fs::read_to_string(&token_file) {
            let trimmed = raw.trim();
            if trimmed.len() == 64 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
                return Ok(trimmed.to_string());
            }
        }
    }

    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|e| format!("CSPRNG token generation failed: {e}"))?;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();

    let tmp_file = access_dir.join(format!("token.{}.tmp", std::process::id()));
    {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp_file)
            .map_err(|e| format!("Failed to write temporary access token: {e}"))?;
        file.write_all(hex.as_bytes())
            .map_err(|e| format!("Failed to flush access token: {e}"))?;
    }
    fs::rename(&tmp_file, &token_file).map_err(|e| format!("Failed to publish access token: {e}"))?;
    Ok(hex)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn extracts_marked_path_ignoring_banners() {
        let noisy = "Welcome to zsh!\n__YGGIT_PATH_START__/opt/homebrew/bin:/usr/bin__YGGIT_PATH_END__\nbye";
        assert_eq!(
            extract_marked_path(noisy),
            Some("/opt/homebrew/bin:/usr/bin".to_string())
        );
        assert_eq!(extract_marked_path("no markers here"), None);
        assert_eq!(
            extract_marked_path("__YGGIT_PATH_START__   __YGGIT_PATH_END__"),
            None
        );
    }

    #[test]
    fn skips_occupied_port_and_allocates_next_free_port() {
        let occupied = TcpListener::bind(("127.0.0.1", 0)).expect("bind ephemeral");
        let port = occupied.local_addr().unwrap().port();
        assert!(!is_port_available(port, "127.0.0.1"));

        let resolved = resolve_available_port(port, "127.0.0.1").expect("resolve fallback port");
        assert_ne!(resolved, port);
    }

    #[test]
    fn provisions_and_reuses_64_hex_access_token() {
        let dir = std::env::temp_dir().join(format!("yggit-rust-token-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let token1 = ensure_access_token(&dir).expect("create token");
        assert_eq!(token1.len(), 64);
        assert!(token1.chars().all(|c| c.is_ascii_hexdigit()));

        let token2 = ensure_access_token(&dir).expect("reuse token");
        assert_eq!(token1, token2);
        let _ = fs::remove_dir_all(&dir);
    }
}
