use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub struct SidecarProcess {
    child: Child,
    /// Holding `stdin` open keeps `desktop-entry.cjs` alive; dropping or killing the host closes the pipe so Node exits immediately.
    _stdin_guard: Option<ChildStdin>,
    stderr_tail: Arc<Mutex<Vec<String>>>,
}

impl SidecarProcess {
    pub fn stop(&mut self) {
        self._stdin_guard.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    pub fn check_early_exit(&mut self) -> Option<String> {
        match self.child.try_wait() {
            Ok(Some(status)) => {
                let tail = self
                    .stderr_tail
                    .lock()
                    .map(|lines| lines.join("\n"))
                    .unwrap_or_default();
                if tail.trim().is_empty() {
                    Some(format!("status={status}"))
                } else {
                    Some(format!("status={status}\n{}", tail.trim()))
                }
            }
            Ok(None) => None,
            Err(err) => Some(format!("wait error: {err}")),
        }
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Locate bundled `yggit-node` sidecar binary (preferring the macOS `LSBackgroundOnly` helper bundle so no Dock icon ever appears).
pub fn resolve_node_sidecar_binary() -> Result<PathBuf, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            #[cfg(target_os = "macos")]
            if let Some(contents_dir) = dir.parent() {
                let helper_bin = contents_dir
                    .join("Helpers")
                    .join("YggitRuntime.app")
                    .join("Contents")
                    .join("MacOS")
                    .join("yggit-node");
                if helper_bin.exists() {
                    return Ok(helper_bin);
                }
            }

            let bin_name = if cfg!(target_os = "windows") {
                "yggit-node.exe"
            } else {
                "yggit-node"
            };
            let candidate = dir.join(bin_name);
            if candidate.exists() {
                return Ok(candidate);
            }
        }
    }
    Ok(PathBuf::from(if cfg!(target_os = "windows") {
        "node.exe"
    } else {
        "node"
    }))
}

/// Locate packaged `Resources/app-root` (or `.desktop-staging/app-root` during local verification).
pub fn resolve_app_root(resource_dir: Option<PathBuf>) -> Result<PathBuf, String> {
    if let Some(res) = resource_dir {
        let candidate = res.join("app-root");
        if candidate.join("server.js").exists() {
            return Ok(candidate);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for rel in [".desktop-staging/app-root", "../.desktop-staging/app-root"] {
            let candidate = cwd.join(rel);
            if candidate.join("server.js").exists() {
                return Ok(candidate);
            }
        }
    }
    Err("Bundled Next.js standalone app-root/server.js was not found".to_string())
}

pub struct SidecarLaunchConfig {
    pub node_bin: PathBuf,
    pub app_root: PathBuf,
    pub data_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub host: String,
    pub port: u16,
    pub auth_token: String,
}

pub fn spawn_node_sidecar(cfg: &SidecarLaunchConfig) -> Result<SidecarProcess, String> {
    fs::create_dir_all(&cfg.data_dir).map_err(|e| format!("Failed to create data directory: {e}"))?;
    fs::create_dir_all(&cfg.logs_dir).map_err(|e| format!("Failed to create logs directory: {e}"))?;

    let entry_script = if cfg.app_root.join("desktop-entry.cjs").exists() {
        cfg.app_root.join("desktop-entry.cjs")
    } else {
        cfg.app_root.join("server.js")
    };
    if !entry_script.exists() {
        return Err(format!("Entry script missing: {}", entry_script.display()));
    }

    let existing_node_opts = std::env::var("NODE_OPTIONS").unwrap_or_default();
    let node_options = if existing_node_opts.contains("--max-old-space-size") {
        existing_node_opts
    } else if existing_node_opts.trim().is_empty() {
        "--max-old-space-size=256".to_string()
    } else {
        format!("{existing_node_opts} --max-old-space-size=256")
    };

    let mut cmd = Command::new(&cfg.node_bin);
    cmd.arg(&entry_script)
        .current_dir(&cfg.app_root)
        .env("NODE_ENV", "production")
        .env("NODE_OPTIONS", node_options)
        .env("YGGIT_PARENT_WATCHDOG", "1")
        .env("YGGIT_SERVICE", "app")
        .env("CHAYA_SERVICE", "app")
        .env("YGGIT_API_LAN", "0")
        .env("CHAYA_API_LAN", "0")
        .env("HOSTNAME", &cfg.host)
        .env("PORT", cfg.port.to_string())
        .env("YGGIT_ROOT", &cfg.app_root)
        .env("CHAYA_ROOT", &cfg.app_root)
        .env("YGGIT_DATA_DIR", &cfg.data_dir)
        .env("CHAYA_DATA_DIR", &cfg.data_dir)
        .env("YGGIT_LOGS_DIR", &cfg.logs_dir)
        .env("CHAYA_LOGS_DIR", &cfg.logs_dir)
        .env("YGGIT_AUTH_TOKEN", &cfg.auth_token)
        .env("CHAYA_AUTH_TOKEN", &cfg.auth_token)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn Node sidecar ({}): {e}", cfg.node_bin.display()))?;

    let stdin_guard = child.stdin.take();
    let stderr_tail = Arc::new(Mutex::new(Vec::new()));
    if let Some(stderr) = child.stderr.take() {
        let tail_clone = Arc::clone(&stderr_tail);
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                eprintln!("[yggit-node] {line}");
                if let Ok(mut guard) = tail_clone.lock() {
                    if guard.len() >= 20 {
                        guard.remove(0);
                    }
                    guard.push(line);
                }
            }
        });
    }

    Ok(SidecarProcess {
        child,
        _stdin_guard: stdin_guard,
        stderr_tail,
    })
}

/// Poll the local HTTP loopback server until it responds, failing fast if the sidecar process exits prematurely.
pub fn wait_for_http_ready(
    port: u16,
    mut sidecar: Option<&mut SidecarProcess>,
    timeout: Duration,
) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);

    while Instant::now() < deadline {
        if let Some(proc_ref) = sidecar.as_deref_mut() {
            if let Some(reason) = proc_ref.check_early_exit() {
                return Err(format!("Embedded Node sidecar exited prematurely ({reason})"));
            }
        }

        if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(200)) {
            let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
            let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
            let req = format!("HEAD /local/workdesk HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
            if stream.write_all(req.as_bytes()).is_ok() {
                let mut buf = [0u8; 64];
                if let Ok(n) = stream.read(&mut buf) {
                    if n >= 12 && buf[..n].starts_with(b"HTTP/1.") {
                        return Ok(());
                    }
                }
            }
        }

        std::thread::sleep(Duration::from_millis(180));
    }

    Err(format!(
        "Timed out waiting for local Yggit server on http://127.0.0.1:{port}"
    ))
}
