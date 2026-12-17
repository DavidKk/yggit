fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "yggit_pick_directory",
                "yggit_open_privacy_settings",
                "yggit_sync_tray",
                "yggit_send_notification",
                "yggit_notification_permission",
                "yggit_notification_request_permission",
                "yggit_update_get_state",
                "yggit_update_check",
                "yggit_update_download_and_verify",
                "yggit_update_install_and_restart",
                "yggit_window_start_dragging",
                "yggit_window_toggle_maximize",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
