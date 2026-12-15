//! pet-agent desktop body (Tauri 2, ADR 0015). Rust stays small: OS credential
//! store, launch flags, window lifecycle. Pet logic runs in the shared
//! TypeScript packages inside the WebView.

mod launch;
mod secrets;

use launch::LaunchOptions;
use tauri::{Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

struct Launch(LaunchOptions);

#[tauri::command]
fn launch_options(state: tauri::State<'_, Launch>) -> LaunchOptions {
    state.0.clone()
}

#[tauri::command]
fn secret_get(key: String) -> Result<Option<String>, String> {
    secrets::read(&secrets::OsStore, &key)
}

#[tauri::command]
fn secret_set(key: String, value: String) -> Result<(), String> {
    secrets::write(&secrets::OsStore, &key, &value)
}

#[tauri::command]
fn secret_delete(key: String) -> Result<(), String> {
    secrets::remove(&secrets::OsStore, &key)
}

#[tauri::command]
fn show_panel(app: tauri::AppHandle) {
    reveal_panel(&app);
}

#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

fn reveal_panel(app: &tauri::AppHandle) {
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.unminimize();
        let _ = panel.show();
        let _ = panel.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let options = launch::parse(std::env::args());
    tauri::Builder::default()
        // A second start focuses the running app instead of a second pet.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            reveal_panel(app)
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .manage(Launch(options))
        .invoke_handler(tauri::generate_handler![
            launch_options,
            secret_get,
            secret_set,
            secret_delete,
            show_panel,
            quit
        ])
        .on_window_event(|window, event| {
            // Closing the panel hides it; the pet and tray keep running.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "panel" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running pet-agent desktop");
}
