//! pet-agent desktop body (Tauri 2, ADR 0015). Rust stays small: OS credential
//! store, launch flags, window lifecycle. Pet logic runs in the shared
//! TypeScript packages inside the WebView.

mod chatgpt;
mod launch;
pub mod pc_control;
mod pc_machine;
mod pet_task;
mod secrets;
mod trust;

use chatgpt::{AiFailure, ChatGpt};
use launch::LaunchOptions;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

struct Launch(LaunchOptions);

#[tauri::command]
fn launch_options(state: tauri::State<'_, Launch>) -> LaunchOptions {
    state.0.clone()
}

/// ChatGPT tokens share the store with the session but are none of the
/// WebView's business.
fn webview_key(key: &str) -> Result<(), String> {
    // Windows compares credential names without case.
    if key.to_ascii_lowercase().starts_with(chatgpt::KEY_PREFIX) {
        Err("invalid key".into())
    } else {
        Ok(())
    }
}

#[tauri::command]
fn secret_get(key: String) -> Result<Option<String>, String> {
    webview_key(&key)?;
    secrets::read(&secrets::OsStore, &key)
}

#[tauri::command]
fn secret_set(key: String, value: String) -> Result<(), String> {
    webview_key(&key)?;
    secrets::write(&secrets::OsStore, &key, &value)
}

#[tauri::command]
fn secret_delete(key: String) -> Result<(), String> {
    webview_key(&key)?;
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

#[tauri::command]
fn pc_status(trust: tauri::State<'_, trust::Level>) -> pc_control::Status {
    pc_control::status(trust.get())
}

/// Sets how often the pet asks; looser needs a native yes (ADR 0032).
#[tauri::command]
async fn pc_set_trust(
    state: tauri::State<'_, trust::Level>,
    trust: trust::Trust,
    german: bool,
) -> Result<trust::Trust, pc_control::Failure> {
    let level = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        level.change(&secrets::OsStore, trust, german, |question| {
            pc_machine::confirm(question, german)
        })
    })
    .await
    .unwrap_or(Err(pc_control::Failure::Failed))
}

/// Asks the user in a native dialog if the level of trust wants it, then runs
/// one action (ADR 0028). Async so
/// that the dialog and winapp never block the UI thread.
#[tauri::command]
async fn pc_run(
    app: tauri::AppHandle,
    state: tauri::State<'_, pc_control::Gate>,
    trust: tauri::State<'_, trust::Level>,
    action: pc_control::Action,
    german: bool,
) -> Result<pc_control::Report, pc_control::Failure> {
    let gate = state.inner().clone();
    let trust = trust.inner().clone();
    let pictures = app.path().picture_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        pc_control::run(&gate, pictures, trust, &action, german)
    })
    .await
    .unwrap_or(Err(pc_control::Failure::Failed))
}

/// Shared by the ChatGPT commands. `stop` ends the running task or sign-in.
#[derive(Clone)]
struct Ai {
    chatgpt: Arc<ChatGpt>,
    stop: Arc<AtomicBool>,
}

/// Network, credential store and dialogs block, so they get their own thread.
async fn apart<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AiFailure> + Send + 'static,
) -> Result<T, AiFailure> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .unwrap_or(Err(AiFailure::Unavailable))
}

#[tauri::command]
async fn ai_status(state: tauri::State<'_, Ai>) -> Result<chatgpt::Status, AiFailure> {
    let ai = state.inner().clone();
    apart(move || Ok(ai.chatgpt.status())).await
}

#[tauri::command]
async fn ai_sign_in(
    state: tauri::State<'_, Ai>,
    other: bool,
) -> Result<chatgpt::Status, AiFailure> {
    let ai = state.inner().clone();
    apart(move || {
        ai.stop.store(false, Ordering::Relaxed);
        ai.chatgpt
            .sign_in(other, &ai.stop, |url| pc_machine::open_page(url).is_ok())
    })
    .await
}

#[tauri::command]
async fn ai_sign_out(state: tauri::State<'_, Ai>) -> Result<bool, AiFailure> {
    let ai = state.inner().clone();
    apart(move || {
        ai.stop.store(true, Ordering::Relaxed);
        ai.chatgpt.sign_out()
    })
    .await
}

#[tauri::command]
async fn ai_models(state: tauri::State<'_, Ai>) -> Result<Vec<chatgpt::Model>, AiFailure> {
    let ai = state.inner().clone();
    apart(move || ai.chatgpt.models()).await
}

/// Lets ChatGPT fulfil a wish step by step, with the same questions as typed sentences.
#[tauri::command]
async fn ai_run(
    app: tauri::AppHandle,
    state: tauri::State<'_, Ai>,
    gate: tauri::State<'_, pc_control::Gate>,
    wish: String,
    model: String,
    german: bool,
    events: tauri::ipc::Channel<pet_task::Event>,
) -> Result<String, AiFailure> {
    let ai = state.inner().clone();
    let gate = gate.inner().clone();
    let trust = app.state::<trust::Level>().inner().clone();
    let pictures = app.path().picture_dir().ok();
    apart(move || {
        let mut opened = gate.enter().map_err(|_| AiFailure::Busy)?;
        ai.stop.store(false, Ordering::Relaxed);
        let schema = pet_task::schema();
        pet_task::run(
            &pc_machine::Machine::new(pictures, ai.stop.clone(), trust),
            &mut opened,
            &wish,
            german,
            |input| {
                ai.chatgpt.answer_or_stop(
                    &model,
                    pet_task::INSTRUCTIONS,
                    input,
                    Some(&schema),
                    || ai.stop.load(Ordering::Relaxed),
                )
            },
            |event| {
                let _ = events.send(event);
            },
        )
    })
    .await
}

/// One chat reply with the user's plan (ADR 0033). Text in, text out: nothing
/// here can act on the PC.
#[tauri::command]
async fn ai_chat(
    state: tauri::State<'_, Ai>,
    model: String,
    messages: Vec<chatgpt::ChatLine>,
) -> Result<String, AiFailure> {
    let ai = state.inner().clone();
    apart(move || ai.chatgpt.chat(&model, &messages)).await
}

#[tauri::command]
fn ai_stop(state: tauri::State<'_, Ai>) {
    state.stop.store(true, Ordering::Relaxed);
}

/// ChatGPT's own page for limits and disconnecting the app.
#[tauri::command]
fn ai_usage() -> bool {
    pc_machine::open_page(chatgpt::USAGE_PAGE).is_ok()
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
        .manage(pc_control::Gate::default())
        .manage(trust::Level::load(&secrets::OsStore))
        .manage(Ai {
            chatgpt: Arc::new(ChatGpt::new()),
            stop: Arc::default(),
        })
        .invoke_handler(tauri::generate_handler![
            launch_options,
            secret_get,
            secret_set,
            secret_delete,
            show_panel,
            quit,
            pc_status,
            pc_run,
            pc_set_trust,
            ai_status,
            ai_sign_in,
            ai_sign_out,
            ai_models,
            ai_run,
            ai_chat,
            ai_stop,
            ai_usage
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

#[cfg(test)]
mod tests {
    #[test]
    fn the_webview_cannot_reach_chatgpt_tokens() {
        assert!(super::webview_key("chatgpt.tokens").is_err());
        assert!(super::webview_key("ChatGPT.tokens.0").is_err());
        assert!(super::webview_key("sb-auth-token").is_ok());
    }
}
