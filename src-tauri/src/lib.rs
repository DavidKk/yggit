mod commands;
mod runtime_env;
mod sidecar;
mod tray;
mod updater;
mod window_state;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem, Submenu};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::commands::{
    yggit_notification_permission, yggit_notification_request_permission, yggit_send_notification,
    yggit_update_check, yggit_update_download_and_verify, yggit_update_get_state,
    yggit_update_install_and_restart,
};
use crate::runtime_env::{ensure_access_token, hydrate_login_shell_path, resolve_available_port};
use crate::sidecar::{resolve_app_root, resolve_node_sidecar_binary, spawn_node_sidecar, wait_for_http_ready, SidecarLaunchConfig, SidecarProcess};
use crate::tray::{sync_system_tray, TrayRuntimeState, TraySyncPayload};
use crate::updater::UpdaterRuntimeState;
use crate::window_state::{read_window_state, write_window_state, WindowBoundsState};

pub(crate) struct DesktopAppState {
    active_root_url: String,
    active_root_origin: String,
    window_state_file: PathBuf,
    pub(crate) sidecar: Mutex<Option<SidecarProcess>>,
    tray_resident: Arc<AtomicBool>,
    pub(crate) tray: TrayRuntimeState,
    pub(crate) last_notification_target: Mutex<Option<(Option<String>, Option<String>)>>,
    pub(crate) updater: UpdaterRuntimeState,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickDirectoryOptions {
    pub prompt: Option<String>,
    pub multiple: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickDirectoryResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cancelled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paths: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SimpleActionResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub(crate) fn verify_trusted_sender(webview: &WebviewWindow, expected_origin: &str) -> Result<(), String> {
    let current = webview.url().map_err(|e| format!("Invalid sender URL: {e}"))?;
    let origin = format!(
        "{}://{}{}",
        current.scheme(),
        current.host_str().unwrap_or_default(),
        current.port().map(|p| format!(":{p}")).unwrap_or_default()
    );
    if origin == expected_origin {
        Ok(())
    } else {
        Err("Untrusted sender frame".to_string())
    }
}

#[tauri::command]
async fn yggit_pick_directory(
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
    options: Option<PickDirectoryOptions>,
) -> Result<PickDirectoryResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(PickDirectoryResponse {
            ok: false,
            cancelled: None,
            paths: None,
            error: Some(err),
        });
    }

    let opts = options.unwrap_or_default();
    let title = opts
        .prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Select Repository Folder")
        .to_string();
    let multiple = opts.multiple.unwrap_or(false);

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let dialog = rfd::FileDialog::new().set_title(&title);
        if multiple {
            dialog.pick_folders()
        } else {
            dialog.pick_folder().map(|p| vec![p])
        }
    })
    .await
    .map_err(|e| format!("Directory dialog task failed: {e}"))?;

    match picked {
        Some(list) if !list.is_empty() => Ok(PickDirectoryResponse {
            ok: true,
            cancelled: None,
            paths: Some(list.into_iter().map(|p| p.to_string_lossy().into_owned()).collect()),
            error: None,
        }),
        _ => Ok(PickDirectoryResponse {
            ok: false,
            cancelled: Some(true),
            paths: None,
            error: None,
        }),
    }
}

#[tauri::command]
async fn yggit_open_privacy_settings(
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
    scope: Option<String>,
) -> Result<SimpleActionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        });
    }

    let key = scope.as_deref().unwrap_or("files_and_folders");
    let target_uri = if cfg!(target_os = "macos") {
        match key {
            "automation" => Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"),
            "filesystem" => Some("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"),
            "notifications" => Some("x-apple.systempreferences:com.apple.Notifications-Settings.extension"),
            _ => Some("x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"),
        }
    } else if cfg!(target_os = "windows") {
        match key {
            "automation" => Some("ms-settings:privacy"),
            "notifications" => Some("ms-settings:notifications"),
            _ => Some("ms-settings:privacy-broadfilesystemaccess"),
        }
    } else {
        None
    };

    let Some(uri) = target_uri else {
        return Ok(SimpleActionResponse {
            ok: false,
            error: Some("Opening system privacy settings is unsupported on this OS".to_string()),
        });
    };

    match open::that_detached(uri) {
        Ok(()) => Ok(SimpleActionResponse { ok: true, error: None }),
        Err(err) => Ok(SimpleActionResponse {
            ok: false,
            error: Some(format!("Failed to open privacy settings: {err}")),
        }),
    }
}

fn resolve_yggit_deep_link_target(raw_url: &str, origin: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return None;
    }
    let parsed = url::Url::parse(trimmed).ok()?;
    if parsed.scheme() != "yggit" {
        return None;
    }
    let host = parsed.host_str().unwrap_or_default();
    let path = parsed.path().trim_matches('/');
    if host != "open" && path != "open" {
        return None;
    }
    let clean_origin = origin.trim_end_matches('/');
    if clean_origin.is_empty() {
        return None;
    }
    match parsed.query() {
        Some(q) if !q.trim().is_empty() => Some(format!("{clean_origin}/local/git?{q}")),
        _ => Some(format!("{clean_origin}/local/git")),
    }
}

fn open_yggit_deep_link_urls(app: &AppHandle, raw_urls: &[String]) {
    let Some(state) = app.try_state::<DesktopAppState>() else {
        return;
    };
    for raw in raw_urls {
        if let Some(target) = resolve_yggit_deep_link_target(raw, &state.active_root_origin) {
            if let Ok(parsed_nav) = target.parse::<tauri::Url>() {
                reveal_or_create_main_window(app);
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.navigate(parsed_nav);
                }
                break;
            }
        }
    }
}

fn reveal_or_create_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    } else {
        let _ = create_main_window(app);
    }
}

#[tauri::command]
fn yggit_sync_tray(
    app: AppHandle,
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
    payload: TraySyncPayload,
) -> Result<SimpleActionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        });
    }
    state.tray_resident.store(payload.enabled, Ordering::Relaxed);
    match sync_system_tray(&app, &state.tray, &payload, reveal_or_create_main_window) {
        Ok(()) => Ok(SimpleActionResponse { ok: true, error: None }),
        Err(err) => Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        }),
    }
}

#[tauri::command]
fn yggit_window_start_dragging(
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<SimpleActionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        });
    }
    match webview.start_dragging() {
        Ok(()) => Ok(SimpleActionResponse { ok: true, error: None }),
        Err(err) => Ok(SimpleActionResponse {
            ok: false,
            error: Some(format!("Failed to start window drag: {err}")),
        }),
    }
}

#[tauri::command]
fn yggit_window_toggle_maximize(
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<SimpleActionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        });
    }
    let maximized = webview.is_maximized().unwrap_or(false);
    let res = if maximized {
        webview.unmaximize()
    } else {
        webview.maximize()
    };
    match res {
        Ok(()) => Ok(SimpleActionResponse { ok: true, error: None }),
        Err(err) => Ok(SimpleActionResponse {
            ok: false,
            error: Some(format!("Failed to toggle window maximize: {err}")),
        }),
    }
}

fn build_bridge_init_script(trusted_origin: &str) -> String {
    let origin_json = serde_json::to_string(trusted_origin).unwrap_or_else(|_| "\"\"".to_string());
    let desktop_os = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    };
    format!(
        r#"(function() {{
  var trustedOrigin = {origin_json};
  var desktopOs = "{desktop_os}";
  if (typeof window === 'undefined' || window.location.origin !== trustedOrigin) return;
  if (document.documentElement) {{
    document.documentElement.dataset.desktopApp = 'true';
    document.documentElement.dataset.desktopOs = desktopOs;
  }} else {{
    document.addEventListener('DOMContentLoaded', function() {{
      document.documentElement.dataset.desktopApp = 'true';
      document.documentElement.dataset.desktopOs = desktopOs;
    }}, {{ once: true }});
  }}
  window.addEventListener('contextmenu', function(event) {{
    event.preventDefault();
  }}, false);
  function invokeCommand(cmd, args) {{
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') {{
      return Promise.resolve({{ ok: false, error: 'Tauri IPC unavailable' }});
    }}
    return internals.invoke(cmd, args || {{}});
  }}
  var INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label, [role="button"], [role="menuitem"], [role="combobox"], [role="tab"], [role="switch"], [contenteditable="true"], [data-no-window-drag], [data-split-handle]';
  function isDraggableTitlebarBlank(event) {{
    if (event.button !== 0 || event.defaultPrevented) return false;
    var el = event.target && event.target.nodeType === 1 ? event.target : (event.target && event.target.parentElement);
    if (!el || typeof el.closest !== 'function') return false;
    if (!el.closest('[data-desktop-titlebar]')) return false;
    if (el.closest(INTERACTIVE_SELECTOR)) return false;
    return true;
  }}
  window.addEventListener('mousedown', function(event) {{
    if (event.detail === 1 && isDraggableTitlebarBlank(event)) {{
      invokeCommand('yggit_window_start_dragging');
    }}
  }}, false);
  window.addEventListener('dblclick', function(event) {{
    if (isDraggableTitlebarBlank(event)) {{
      invokeCommand('yggit_window_toggle_maximize');
    }}
  }}, false);
  var bridge = Object.freeze({{
    runtime: 'tauri',
    platform: desktopOs,
    serviceMode: 'app',
    pickDirectory: function(options) {{
      return invokeCommand('yggit_pick_directory', {{ options: options || {{}} }});
    }},
    openPrivacySettings: function(scope) {{
      return invokeCommand('yggit_open_privacy_settings', {{ scope: scope || 'files_and_folders' }});
    }},
    syncTray: function(payload) {{
      return invokeCommand('yggit_sync_tray', {{ payload: payload || {{ enabled: false }} }});
    }},
    sendNotification: function(payload) {{
      return invokeCommand('yggit_send_notification', {{ payload: payload || {{ title: 'Yggit' }} }});
    }},
    getNotificationPermission: function() {{
      return invokeCommand('yggit_notification_permission');
    }},
    requestNotificationPermission: function() {{
      return invokeCommand('yggit_notification_request_permission');
    }},
    getUpdateState: function() {{
      return invokeCommand('yggit_update_get_state');
    }},
    checkForUpdates: function() {{
      return invokeCommand('yggit_update_check');
    }},
    downloadAndVerifyUpdate: function() {{
      return invokeCommand('yggit_update_download_and_verify');
    }},
    installUpdateAndRestart: function() {{
      return invokeCommand('yggit_update_install_and_restart');
    }}
  }});
  try {{
    Object.defineProperty(window, 'yggitDesktop', {{
      configurable: false,
      enumerable: true,
      writable: false,
      value: bridge
    }});
  }} catch (_) {{
    window.yggitDesktop = bridge;
  }}
}})();"#,
    )
}

fn install_native_menu(app: &AppHandle) -> tauri::Result<()> {
    let reload_item = MenuItemBuilder::with_id("view_reload", "Reload")
        .accelerator("CmdOrCtrl+R")
        .build(app)?;
    let devtools_item = MenuItemBuilder::with_id("view_devtools", "Toggle Developer Tools")
        .accelerator(if cfg!(target_os = "macos") { "Alt+Cmd+I" } else { "Ctrl+Shift+I" })
        .build(app)?;

    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;

    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &reload_item,
            &devtools_item,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;

    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    let menu = if cfg!(target_os = "macos") {
        let app_menu = Submenu::with_items(
            app,
            "Yggit",
            true,
            &[
                &PredefinedMenuItem::about(app, None, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::services(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::quit(app, None)?,
            ],
        )?;
        Menu::with_items(app, &[&app_menu, &edit_menu, &view_menu, &window_menu])?
    } else {
        Menu::with_items(app, &[&edit_menu, &view_menu, &window_menu])?
    };

    app.set_menu(menu)?;
    app.on_menu_event(|app_handle, event| {
        if let Some(win) = app_handle.get_webview_window("main") {
            match event.id().as_ref() {
                "view_reload" => {
                    let _ = win.eval("window.location.reload()");
                }
                #[cfg(debug_assertions)]
                "view_devtools" => {
                    if win.is_devtools_open() {
                        win.close_devtools();
                    } else {
                        win.open_devtools();
                    }
                }
                _ => {}
            }
        }
    });
    Ok(())
}

fn create_main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    let state = app.state::<DesktopAppState>();
    let monitors = app.available_monitors().unwrap_or_default();
    let win_state = read_window_state(&state.window_state_file, &monitors);
    let target_url: tauri::Url = state
        .active_root_url
        .parse()
        .map_err(|e| format!("Invalid root URL: {e}"))?;
    let expected_origin = state.active_root_origin.clone();
    let init_script = build_bridge_init_script(&expected_origin);

    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(target_url))
        .title("Yggit")
        .inner_size(win_state.width as f64, win_state.height as f64)
        .min_inner_size(960.0, 640.0)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .initialization_script(&init_script)
        .on_navigation(move |nav_url| {
            let nav_origin = format!(
                "{}://{}{}",
                nav_url.scheme(),
                nav_url.host_str().unwrap_or_default(),
                nav_url.port().map(|p| format!(":{p}")).unwrap_or_default()
            );
            if nav_origin == expected_origin {
                return true;
            }
            if nav_url.scheme() == "http" || nav_url.scheme() == "https" {
                let _ = open::that_detached(nav_url.as_str());
            }
            false
        });

    if let (Some(x), Some(y)) = (win_state.x, win_state.y) {
        builder = builder.position(x as f64, y as f64);
    } else {
        builder = builder.center();
    }

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(15.0, 24.0));
    }

    let window = builder.build().map_err(|e| format!("Failed to create main window: {e}"))?;
    if win_state.is_maximized {
        let _ = window.maximize();
    }

    let state_file = state.window_state_file.clone();
    let tray_resident = Arc::clone(&state.tray_resident);
    let win_clone = window.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::CloseRequested { .. }
        ) {
            let is_maximized = win_clone.is_maximized().unwrap_or(false);
            let size: PhysicalSize<u32> = win_clone.inner_size().unwrap_or(PhysicalSize::new(1280, 840));
            let pos: Option<PhysicalPosition<i32>> = win_clone.outer_position().ok();
            let scale = win_clone.scale_factor().unwrap_or(1.0);
            let logical_w = ((size.width as f64) / scale).round().max(640.0) as u32;
            let logical_h = ((size.height as f64) / scale).round().max(480.0) as u32;
            write_window_state(
                &state_file,
                &WindowBoundsState {
                    width: logical_w,
                    height: logical_h,
                    x: pos.map(|p| ((p.x as f64) / scale).round() as i32),
                    y: pos.map(|p| ((p.y as f64) / scale).round() as i32),
                    is_maximized,
                },
            );
        }

        if matches!(event, WindowEvent::Resized(_)) {
            let is_full = win_clone.is_fullscreen().unwrap_or(false);
            let flag = if is_full { "true" } else { "false" };
            let _ = win_clone.eval(&format!(
                "if(document.documentElement)document.documentElement.dataset.windowFullscreen='{flag}';"
            ));
        }

        if let WindowEvent::CloseRequested { api, .. } = event {
            if cfg!(target_os = "macos") || tray_resident.load(Ordering::Relaxed) {
                api.prevent_close();
                let _ = win_clone.hide();
            }
        }
    });

    Ok(window)
}

fn show_startup_error_and_exit(title: &str, detail: &str) -> ! {
    eprintln!("[yggit-desktop] {title}: {detail}");
    rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title(title)
        .set_description(detail)
        .set_buttons(rfd::MessageButtons::Ok)
        .show();
    std::process::exit(1);
}

pub fn run() {
    hydrate_login_shell_path();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            reveal_or_create_main_window(app);
            open_yggit_deep_link_urls(app, &args);
        }))
        .invoke_handler(tauri::generate_handler![
            yggit_pick_directory,
            yggit_open_privacy_settings,
            yggit_sync_tray,
            yggit_send_notification,
            yggit_notification_permission,
            yggit_notification_request_permission,
            yggit_update_get_state,
            yggit_update_check,
            yggit_update_download_and_verify,
            yggit_update_install_and_restart,
            yggit_window_start_dragging,
            yggit_window_toggle_maximize
        ])
        .setup(|app| {
            let external = std::env::var("YGGIT_DESKTOP_EXTERNAL")
                .or_else(|_| std::env::var("YGGIT_ELECTRON_EXTERNAL"))
                .map(|v| v == "1")
                .unwrap_or(false);
            let preferred_port = std::env::var("PORT")
                .or_else(|_| std::env::var("YGGIT_PORT"))
                .ok()
                .and_then(|v| v.parse::<u16>().ok())
                .unwrap_or(9009);
            let host = "127.0.0.1".to_string();

            let active_port = if external {
                preferred_port
            } else {
                resolve_available_port(preferred_port, &host)
                    .unwrap_or_else(|err| show_startup_error_and_exit("Yggit Port Error", &err))
            };

            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|err| show_startup_error_and_exit("Yggit Data Path Error", &err.to_string()));
            let data_dir = app_data_dir.join("data");
            let logs_dir = app_data_dir.join("logs");
            let window_state_file = app_data_dir.join("window-state.json");

            let auth_token = ensure_access_token(&data_dir)
                .unwrap_or_else(|err| show_startup_error_and_exit("Yggit Auth Token Error", &err));

            let mut sidecar_opt = if external {
                None
            } else {
                let resource_dir = app.path().resource_dir().ok();
                let app_root = resolve_app_root(resource_dir)
                    .unwrap_or_else(|err| show_startup_error_and_exit("Yggit Bundle Error", &err));
                let node_bin = resolve_node_sidecar_binary()
                    .unwrap_or_else(|err| show_startup_error_and_exit("Yggit Runtime Error", &err));

                let proc_handle = spawn_node_sidecar(&SidecarLaunchConfig {
                    node_bin,
                    app_root,
                    data_dir,
                    logs_dir,
                    host: host.clone(),
                    port: active_port,
                    auth_token,
                })
                .unwrap_or_else(|err| show_startup_error_and_exit("Yggit Server Launch Error", &err));
                Some(proc_handle)
            };

            if let Err(err) = wait_for_http_ready(active_port, sidecar_opt.as_mut(), Duration::from_secs(90)) {
                if let Some(mut s) = sidecar_opt.take() {
                    s.stop();
                }
                show_startup_error_and_exit("Yggit Startup Error", &err);
            }

            let active_root_origin = format!("http://{host}:{active_port}");
            let active_root_url = format!("{active_root_origin}/local/workdesk");

            app.manage(DesktopAppState {
                active_root_url,
                active_root_origin,
                window_state_file,
                sidecar: Mutex::new(sidecar_opt),
                tray_resident: Arc::new(AtomicBool::new(false)),
                tray: TrayRuntimeState::default(),
                last_notification_target: Mutex::new(None),
                updater: UpdaterRuntimeState::new(app_data_dir.clone()),
            });

            let _ = install_native_menu(app.handle());
            create_main_window(app.handle())
                .unwrap_or_else(|err| show_startup_error_and_exit("Yggit Window Error", &err));

            let startup_args: Vec<String> = std::env::args().collect();
            open_yggit_deep_link_urls(app.handle(), &startup_args);

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Yggit Tauri application");

    app.run(|app_handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let url_strings: Vec<String> = urls.into_iter().map(|u| u.to_string()).collect();
            open_yggit_deep_link_urls(app_handle, &url_strings);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows, ..
        } => {
            if !has_visible_windows {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                } else {
                    let _ = create_main_window(app_handle);
                }
            }
        }
        RunEvent::Exit => {
            if let Some(state) = app_handle.try_state::<DesktopAppState>() {
                if let Ok(mut guard) = state.sidecar.lock() {
                    if let Some(mut child) = guard.take() {
                        child.stop();
                    }
                }
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::resolve_yggit_deep_link_target;

    #[test]
    fn converts_yggit_open_protocol_to_local_git_url() {
        let out = resolve_yggit_deep_link_target(
            "yggit://open?repo=%2Frepo%2Fdemo&branch=feat%2Fradar&compareBase=main",
            "http://127.0.0.1:9009",
        );
        assert_eq!(
            out.as_deref(),
            Some("http://127.0.0.1:9009/local/git?repo=%2Frepo%2Fdemo&branch=feat%2Fradar&compareBase=main")
        );
    }

    #[test]
    fn rejects_non_yggit_or_unknown_deep_link_hosts() {
        assert_eq!(
            resolve_yggit_deep_link_target("https://evil.example/open?repo=x", "http://127.0.0.1:9009"),
            None
        );
        assert_eq!(
            resolve_yggit_deep_link_target("yggit://exec?cmd=rm", "http://127.0.0.1:9009"),
            None
        );
    }
}
