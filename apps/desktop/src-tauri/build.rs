fn main() {
    // Only these app commands exist; each window must be granted them explicitly
    // in capabilities/ (least privilege).
    let commands = &[
        "launch_options",
        "secret_get",
        "secret_set",
        "secret_delete",
        "show_panel",
        "quit",
        "pc_status",
        "pc_run",
        "pc_set_trust",
        "pc_remote_status",
        "pc_set_remote",
        "pc_remote_poll",
        "ai_status",
        "ai_sign_in",
        "ai_sign_out",
        "ai_models",
        "ai_run",
        "ai_stop",
        "ai_usage",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run tauri-build");
}
