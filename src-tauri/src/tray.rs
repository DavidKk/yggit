use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};

pub const TRAY_ID: &str = "yggit-tray";

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayNotificationItem {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub href: Option<String>,
    #[serde(default)]
    pub unread: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayMenuLabels {
    pub header: String,
    pub empty_hint: String,
    pub open_app: String,
    pub mark_all_read: String,
    pub pause_notifications: String,
    pub resume_notifications: String,
    #[serde(default = "default_check_updates_label")]
    pub check_updates: String,
    pub quit: String,
}

fn default_check_updates_label() -> String {
    "Check for Updates…".to_string()
}

impl Default for TrayMenuLabels {
    fn default() -> Self {
        Self {
            header: "Yggit Notifications".to_string(),
            empty_hint: "No recent notifications".to_string(),
            open_app: "Open Yggit".to_string(),
            mark_all_read: "Mark all as read".to_string(),
            pause_notifications: "Pause notifications".to_string(),
            resume_notifications: "Resume notifications".to_string(),
            check_updates: default_check_updates_label(),
            quit: "Quit Yggit".to_string(),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraySyncPayload {
    pub enabled: bool,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub unread_count: u32,
    #[serde(default)]
    pub items: Vec<TrayNotificationItem>,
    #[serde(default)]
    pub labels: TrayMenuLabels,
}

#[derive(Default)]
pub struct TrayRuntimeState {
    pub items: Mutex<Vec<TrayNotificationItem>>,
}

fn format_tray_item_label(item: &TrayNotificationItem) -> String {
    let prefix = if item.unread { "* " } else { "  " };
    let title = item.title.trim();
    match item.subtitle.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(sub) => {
            let combined = format!("{prefix}{title} — {sub}");
            if combined.chars().count() > 68 {
                let truncated: String = combined.chars().take(67).collect();
                format!("{truncated}…")
            } else {
                combined
            }
        }
        None => {
            let combined = format!("{prefix}{title}");
            if combined.chars().count() > 68 {
                let truncated: String = combined.chars().take(67).collect();
                format!("{truncated}…")
            } else {
                combined
            }
        }
    }
}

fn build_tray_menu(app: &AppHandle, payload: &TraySyncPayload) -> tauri::Result<Menu<tauri::Wry>> {
    let header_item = MenuItemBuilder::with_id("tray_header", &payload.labels.header)
        .enabled(false)
        .build(app)?;

    let mut builder = MenuBuilder::new(app).item(&header_item).separator();

    if payload.items.is_empty() {
        let empty_item = MenuItemBuilder::with_id("tray_empty", &payload.labels.empty_hint)
            .enabled(false)
            .build(app)?;
        builder = builder.item(&empty_item);
    } else {
        for (idx, item) in payload.items.iter().take(8).enumerate() {
            let label = format_tray_item_label(item);
            let menu_item = MenuItemBuilder::with_id(format!("tray_item_{idx}"), label).build(app)?;
            builder = builder.item(&menu_item);
        }
    }

    builder = builder.separator();

    if payload.unread_count > 0 {
        let mark_read = MenuItemBuilder::with_id("tray_mark_read", &payload.labels.mark_all_read).build(app)?;
        builder = builder.item(&mark_read);
    }

    let pause_label = if payload.paused {
        &payload.labels.resume_notifications
    } else {
        &payload.labels.pause_notifications
    };
    let toggle_pause = MenuItemBuilder::with_id("tray_toggle_pause", pause_label).build(app)?;
    let check_updates = MenuItemBuilder::with_id("tray_check_updates", &payload.labels.check_updates).build(app)?;
    let open_app = MenuItemBuilder::with_id("tray_open_app", &payload.labels.open_app).build(app)?;
    let quit_app = MenuItemBuilder::with_id("tray_quit", &payload.labels.quit).build(app)?;

    builder
        .item(&toggle_pause)
        .item(&check_updates)
        .item(&open_app)
        .separator()
        .item(&quit_app)
        .build()
}

fn emit_tray_action_to_webview(app: &AppHandle, detail_json: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let script = format!(
            "window.dispatchEvent(new CustomEvent('yggit:tray-action', {{ detail: {detail_json} }}));"
        );
        let _ = win.eval(&script);
    }
}

/// Synchronize the native macOS Menu Bar / Windows System Tray icon and dropdown menu with opt-in frontend state.
pub fn sync_system_tray<F>(
    app: &AppHandle,
    tray_state: &TrayRuntimeState,
    payload: &TraySyncPayload,
    reveal_main_window: F,
) -> Result<(), String>
where
    F: Fn(&AppHandle) + Send + Sync + 'static,
{
    if !payload.enabled {
        if let Ok(mut guard) = tray_state.items.lock() {
            guard.clear();
        }
        let _ = app.remove_tray_by_id(TRAY_ID);
        return Ok(());
    }

    if let Ok(mut guard) = tray_state.items.lock() {
        *guard = payload.items.iter().take(8).cloned().collect();
    }

    let menu = build_tray_menu(app, payload).map_err(|e| format!("Failed to build tray menu: {e}"))?;
    let badge_title = if payload.unread_count > 0 {
        format!(" {}", payload.unread_count)
    } else {
        String::new()
    };

    if let Some(existing) = app.tray_by_id(TRAY_ID) {
        existing
            .set_menu(Some(menu))
            .map_err(|e| format!("Failed to update tray menu: {e}"))?;
        let _ = existing.set_title(Some(&badge_title));
        let _ = existing.set_tooltip(Some(&payload.labels.header));
        return Ok(());
    }

    let tray_builder = TrayIconBuilder::with_id(TRAY_ID)
        .icon_templated(tauri::include_image!("icons/tray-icon.png"))
        .menu(&menu)
        .show_menu_on_left_click(true)
        .tooltip(&payload.labels.header)
        .title(&badge_title);

    tray_builder
        .on_menu_event(move |app_handle, event| {
            let id_str = event.id().as_ref();
            match id_str {
                "tray_open_app" => {
                    reveal_main_window(app_handle);
                }
                "tray_mark_read" => {
                    emit_tray_action_to_webview(app_handle, r#"{"type":"mark_all_read"}"#);
                }
                "tray_toggle_pause" => {
                    emit_tray_action_to_webview(app_handle, r#"{"type":"toggle_pause"}"#);
                }
                "tray_check_updates" => {
                    reveal_main_window(app_handle);
                    emit_tray_action_to_webview(app_handle, r#"{"type":"check_updates"}"#);
                }
                "tray_quit" => {
                    app_handle.exit(0);
                }
                other if other.starts_with("tray_item_") => {
                    if let Ok(idx) = other.trim_start_matches("tray_item_").parse::<usize>() {
                        reveal_main_window(app_handle);
                        if let Some(state) = app_handle.try_state::<crate::DesktopAppState>() {
                            if let Ok(guard) = state.tray.items.lock() {
                                if let Some(target) = guard.get(idx) {
                                    let payload_json = serde_json::json!({
                                        "type": "navigate",
                                        "id": target.id,
                                        "href": target.href,
                                    })
                                    .to_string();
                                    emit_tray_action_to_webview(app_handle, &payload_json);
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        })
        .build(app)
        .map_err(|e| format!("Failed to create system tray icon: {e}"))?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_tray_item_labels_cleanly_without_overflow() {
        let item = TrayNotificationItem {
            id: "n1".to_string(),
            title: "Agent task finished".to_string(),
            subtitle: Some("sline-theme-editor · synced 2 branches and pruned 1 stale ref".to_string()),
            href: Some("/local/workdesk".to_string()),
            unread: true,
        };
        let formatted = format_tray_item_label(&item);
        assert!(formatted.starts_with("* Agent task finished"));
        assert!(formatted.chars().count() <= 68);
    }
}
