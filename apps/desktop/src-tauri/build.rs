use std::path::Path;

const API: &str = "VITE_API_BASE_URL";

/// The WebView gets this address from Vite; Rust needs the same one
/// (`remote.rs`). Same order as Vite: environment first, then the most specific file.
fn api_address() -> Option<String> {
    println!("cargo:rerun-if-env-changed={API}");
    if let Ok(value) = std::env::var(API) {
        return Some(value);
    }
    let mode = if tauri_build::is_dev() {
        "development"
    } else {
        "production"
    };
    let files = [
        format!(".env.{mode}.local"),
        format!(".env.{mode}"),
        ".env.local".into(),
        ".env".into(),
    ];
    let mut found = None;
    for file in files {
        let path = Path::new("..").join(file);
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        println!("cargo:rerun-if-changed={}", path.display());
        let value = text.lines().rev().find_map(|line| {
            let (key, value) = line.trim().split_once('=')?;
            (key.trim() == API).then(|| value.trim().trim_matches(['"', '\'']).to_string())
        });
        found = found.or(value);
    }
    found
}

fn main() {
    if let Some(address) = api_address() {
        println!("cargo:rustc-env={API}={address}");
    }
    // Only these app commands exist; each window must be granted them explicitly
    // in capabilities/ (least privilege).
    let commands = &[
        "launch_options",
        "secret_get",
        "secret_set",
        "secret_delete",
        "show_panel",
        "quit",
        "open_web_page",
        "pc_status",
        "pc_run",
        "pc_set_trust",
        "pc_remote_status",
        "pc_set_remote",
        "pc_remote_poll",
        "mcp_list",
        "mcp_set",
        "ai_status",
        "ai_sign_in",
        "ai_sign_out",
        "ai_models",
        "ai_run",
        "ai_chat",
        "ai_stop",
        "ai_usage",
        "voice_status",
        "voice_download",
        "voice_download_stop",
        "voice_remove",
        "voice_speak",
        "voice_stop",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run tauri-build");
}
