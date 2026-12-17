use crate::updater::{
    check_for_updates, download_and_verify_update, install_verified_update,
    PublicUpdateStateSnapshot,
};
use crate::{verify_trusted_sender, DesktopAppState, SimpleActionResponse};
use serde::{Deserialize, Serialize};
use tauri::plugin::PermissionState;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_notification::NotificationExt;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeNotificationPayload {
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub href: Option<String>,
    /// When true, suppress the OS banner if the Yggit window is visible, unminimized, and actively focused.
    #[serde(default)]
    pub only_when_unfocused: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPermissionResponse {
    pub ok: bool,
    pub granted: bool,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCommandResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<PublicUpdateStateSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn map_permission_state(state: PermissionState) -> (&'static str, bool) {
    match state {
        PermissionState::Granted => ("granted", true),
        PermissionState::Denied => ("denied", false),
        PermissionState::Prompt | PermissionState::PromptWithRationale => ("default", false),
    }
}

pub fn is_main_window_backgrounded(app: &AppHandle) -> bool {
    let Some(win) = app.get_webview_window("main") else {
        return true;
    };
    let minimized = win.is_minimized().unwrap_or(false);
    let visible = win.is_visible().unwrap_or(true);
    let focused = win.is_focused().unwrap_or(true);
    minimized || !visible || !focused
}

#[tauri::command]
pub fn yggit_notification_permission(
    app: AppHandle,
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<NotificationPermissionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(NotificationPermissionResponse {
            ok: false,
            granted: false,
            state: "denied".to_string(),
            error: Some(err),
        });
    }
    match app.notification().permission_state() {
        Ok(perm) => {
            let (label, granted) = map_permission_state(perm);
            Ok(NotificationPermissionResponse {
                ok: true,
                granted,
                state: label.to_string(),
                error: None,
            })
        }
        Err(_) => Ok(NotificationPermissionResponse {
            ok: true,
            granted: true,
            state: "granted".to_string(),
            error: None,
        }),
    }
}

#[tauri::command]
pub fn yggit_notification_request_permission(
    app: AppHandle,
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<NotificationPermissionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(NotificationPermissionResponse {
            ok: false,
            granted: false,
            state: "denied".to_string(),
            error: Some(err),
        });
    }

    let current = app
        .notification()
        .permission_state()
        .unwrap_or(PermissionState::Granted);
    let resolved = match current {
        PermissionState::Granted => PermissionState::Granted,
        PermissionState::Denied => PermissionState::Denied,
        PermissionState::Prompt | PermissionState::PromptWithRationale => app
            .notification()
            .request_permission()
            .unwrap_or(PermissionState::Granted),
    };

    let (label, granted) = map_permission_state(resolved);
    Ok(NotificationPermissionResponse {
        ok: true,
        granted,
        state: label.to_string(),
        error: None,
    })
}

#[tauri::command]
pub fn yggit_send_notification(
    app: AppHandle,
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
    payload: NativeNotificationPayload,
) -> Result<SimpleActionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        });
    }

    if payload.only_when_unfocused && !is_main_window_backgrounded(&app) {
        return Ok(SimpleActionResponse {
            ok: true,
            error: None,
        });
    }

    if payload.href.is_some() || payload.id.is_some() {
        if let Ok(mut guard) = state.last_notification_target.lock() {
            *guard = Some((payload.id.clone(), payload.href.clone()));
        }
    }

    let mut builder = app.notification().builder().title(payload.title.trim());
    if let Some(body) = payload.body.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        builder = builder.body(body);
    }
    match builder.show() {
        Ok(()) => Ok(SimpleActionResponse {
            ok: true,
            error: None,
        }),
        Err(err) => Ok(SimpleActionResponse {
            ok: false,
            error: Some(format!("Native notification dispatch failed: {err}")),
        }),
    }
}

#[tauri::command]
pub fn yggit_update_get_state(
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<UpdateCommandResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(UpdateCommandResponse {
            ok: false,
            state: None,
            error: Some(err),
        });
    }
    Ok(UpdateCommandResponse {
        ok: true,
        state: Some(state.updater.snapshot()),
        error: None,
    })
}

#[tauri::command]
pub async fn yggit_update_check(
    app: AppHandle,
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<UpdateCommandResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(UpdateCommandResponse {
            ok: false,
            state: None,
            error: Some(err),
        });
    }
    let snap = check_for_updates(app, &state.updater).await;
    Ok(UpdateCommandResponse {
        ok: true,
        state: Some(snap),
        error: None,
    })
}

#[tauri::command]
pub async fn yggit_update_download_and_verify(
    app: AppHandle,
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<UpdateCommandResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(UpdateCommandResponse {
            ok: false,
            state: None,
            error: Some(err),
        });
    }
    let snap = download_and_verify_update(app, &state.updater).await;
    Ok(UpdateCommandResponse {
        ok: true,
        state: Some(snap),
        error: None,
    })
}

#[tauri::command]
pub fn yggit_update_install_and_restart(
    app: AppHandle,
    webview: WebviewWindow,
    state: tauri::State<'_, DesktopAppState>,
) -> Result<SimpleActionResponse, String> {
    if let Err(err) = verify_trusted_sender(&webview, &state.active_root_origin) {
        return Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        });
    }
    match install_verified_update(&app, &state.updater, &state.sidecar) {
        Ok(()) => Ok(SimpleActionResponse {
            ok: true,
            error: None,
        }),
        Err(err) => Ok(SimpleActionResponse {
            ok: false,
            error: Some(err),
        }),
    }
}
