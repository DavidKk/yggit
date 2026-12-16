use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use tauri::Monitor;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowBoundsState {
    pub width: u32,
    pub height: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y: Option<i32>,
    #[serde(default)]
    pub is_maximized: bool,
}

impl Default for WindowBoundsState {
    fn default() -> Self {
        Self {
            width: 1280,
            height: 840,
            x: None,
            y: None,
            is_maximized: false,
        }
    }
}

/// Read persisted window bounds and clamp off-screen coordinates if an external monitor was unplugged.
pub fn read_window_state(state_file: &Path, monitors: &[Monitor]) -> WindowBoundsState {
    let monitor_rects: Vec<(i32, i32, u32, u32)> = monitors
        .iter()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            (pos.x, pos.y, size.width, size.height)
        })
        .collect();
    read_window_state_with_rects(state_file, &monitor_rects)
}

fn read_window_state_with_rects(
    state_file: &Path,
    monitors: &[(i32, i32, u32, u32)],
) -> WindowBoundsState {
    let fallback = WindowBoundsState::default();
    let Ok(text) = fs::read_to_string(state_file) else {
        return fallback;
    };
    let Ok(parsed) = serde_json::from_str::<WindowBoundsState>(&text) else {
        return fallback;
    };

    let width = if parsed.width >= 640 { parsed.width } else { fallback.width };
    let height = if parsed.height >= 480 { parsed.height } else { fallback.height };

    if let (Some(x), Some(y)) = (parsed.x, parsed.y) {
        if !monitors.is_empty() {
            let visible = monitors.iter().any(|&(mx, my, mw, mh)| {
                let mx2 = mx.saturating_add(mw as i32);
                let my2 = my.saturating_add(mh as i32);
                let wx2 = x.saturating_add(width as i32);
                let wy2 = y.saturating_add(height as i32);
                let overlap_x = wx2.min(mx2) - x.max(mx);
                let overlap_y = wy2.min(my2) - y.max(my);
                overlap_x >= 120 && overlap_y >= 80
            });
            if visible {
                return WindowBoundsState {
                    width,
                    height,
                    x: Some(x),
                    y: Some(y),
                    is_maximized: parsed.is_maximized,
                };
            }
        }
    }

    WindowBoundsState {
        width,
        height,
        x: None,
        y: None,
        is_maximized: parsed.is_maximized,
    }
}

pub fn write_window_state(state_file: &Path, state: &WindowBoundsState) {
    if let Some(parent) = state_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(state_file, json);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_offscreen_window_coordinates_and_preserves_visible_bounds() {
        let dir = std::env::temp_dir().join(format!("yggit-win-state-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let file = dir.join("window-state.json");
        let monitors = [(0, 0, 1920, 1080)];

        write_window_state(
            &file,
            &WindowBoundsState {
                width: 1400,
                height: 900,
                x: Some(100),
                y: Some(80),
                is_maximized: false,
            },
        );
        let restored = read_window_state_with_rects(&file, &monitors);
        assert_eq!(restored.x, Some(100));
        assert_eq!(restored.y, Some(80));
        assert_eq!(restored.width, 1400);

        write_window_state(
            &file,
            &WindowBoundsState {
                width: 1400,
                height: 900,
                x: Some(-3000),
                y: Some(-2000),
                is_maximized: true,
            },
        );
        let clamped = read_window_state_with_rects(&file, &monitors);
        assert_eq!(clamped.x, None);
        assert_eq!(clamped.y, None);
        assert!(clamped.is_maximized);
        let _ = fs::remove_dir_all(&dir);
    }
}
