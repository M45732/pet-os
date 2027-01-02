//! pet-agent desktop body (Tauri 2, ADR 0015). Rust stays small: OS credential
//! store, launch flags, window lifecycle. Pet logic runs in the shared
//! TypeScript packages inside the WebView.

mod chatgpt;
mod launch;
mod mcp;
mod mcp_scan;
pub mod pc_control;
mod pc_machine;
mod pet_task;
mod remote;
mod secrets;
mod trust;
mod voice;

use chatgpt::{AiFailure, ChatGpt};
use launch::LaunchOptions;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager, WindowEvent};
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
    wish: pet_task::Wish,
    model: String,
    german: bool,
    events: tauri::ipc::Channel<pet_task::Event>,
) -> Result<pet_task::Ending, AiFailure> {
    let ai = state.inner().clone();
    let gate = gate.inner().clone();
    let trust = app.state::<trust::Level>().inner().clone();
    let known = app.state::<mcp::Known>().inner().clone();
    let pictures = app.path().picture_dir().ok();
    apart(move || {
        let mut opened = gate.enter().map_err(|_| AiFailure::Busy)?;
        ai.stop.store(false, Ordering::Relaxed);
        let stop = || ai.stop.load(Ordering::Relaxed);
        let allowed = |id: &str| mcp::allowed(&secrets::OsStore, id);
        let mut toolbox = mcp::Toolbox::open(mcp_scan::scan(), &known, &allowed, &stop);
        let catalogue = toolbox.catalogue();
        let schema = pet_task::schema(catalogue.is_some());
        let instructions = pet_task::instructions(catalogue.as_deref());
        pet_task::run(
            &pc_machine::Machine::new(pictures, ai.stop.clone(), trust),
            &mut opened,
            &mut toolbox,
            &wish,
            german,
            |input| {
                ai.chatgpt
                    .answer_or_stop(&model, &instructions, input, Some(&schema), stop)
            },
            |event| {
                let _ = events.send(event);
            },
        )
    })
    .await
}

/// One chat reply with the user's plan (ADR 0034). Text in, text out: nothing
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
fn ai_stop(state: tauri::State<'_, Ai>, remote: tauri::State<'_, remote::Remote>) {
    state.stop.store(true, Ordering::Relaxed);
    remote.stop.store(true, Ordering::Relaxed);
}

/// ChatGPT's own page for limits and disconnecting the app.
#[tauri::command]
fn ai_usage() -> bool {
    pc_machine::open_page(chatgpt::USAGE_PAGE).is_ok()
}

/// Pages of the web app for what needs a browser session (ADR 0039). A closed
/// set: the WebView names a page, never an address.
fn web_page(page: &str) -> Option<String> {
    let path = match page {
        "skills" => "/skills",
        "devices" => "/devices",
        _ => return None,
    };
    remote::origin().map(|origin| format!("{origin}{path}"))
}

#[tauri::command]
fn open_web_page(page: String) -> bool {
    web_page(&page).is_some_and(|url| pc_machine::open_page(&url).is_ok())
}

/// The local voice (ADR 0040): what is there, and the download.
#[tauri::command]
fn voice_status(voice: tauri::State<'_, voice::Voice>, german: bool) -> voice::Status {
    voice.status(german)
}

async fn voice_work<T: Send + 'static>(
    voice: &voice::Voice,
    work: impl FnOnce(voice::Voice) -> Result<T, voice::VoiceFailure> + Send + 'static,
) -> Result<T, voice::VoiceFailure> {
    let voice = voice.clone();
    tauri::async_runtime::spawn_blocking(move || work(voice))
        .await
        .unwrap_or(Err(voice::VoiceFailure::Failed))
}

/// Reports the bytes that are there, at most once per percent.
#[tauri::command]
async fn voice_download(
    voice: tauri::State<'_, voice::Voice>,
    german: bool,
    progress: tauri::ipc::Channel<u64>,
) -> Result<(), voice::VoiceFailure> {
    let step = voice.status(german).bytes / 100;
    voice_work(voice.inner(), move |voice| {
        let mut shown = 0;
        voice.download(german, |bytes| {
            if bytes >= shown + step {
                shown = bytes;
                let _ = progress.send(bytes);
            }
        })
    })
    .await
}

#[tauri::command]
fn voice_download_stop(voice: tauri::State<'_, voice::Voice>) {
    voice.stop_download();
}

#[tauri::command]
async fn voice_remove(
    voice: tauri::State<'_, voice::Voice>,
    german: bool,
) -> Result<(), voice::VoiceFailure> {
    voice_work(voice.inner(), move |voice| voice.remove(german)).await
}

/// Raw samples: 16 bit, mono, 24 kHz.
#[tauri::command]
async fn voice_speak(
    state: tauri::State<'_, voice::Voice>,
    text: String,
    voice: String,
    german: bool,
) -> Result<tauri::ipc::Response, voice::VoiceFailure> {
    let ticket = state.ticket();
    voice_work(state.inner(), move |state| {
        state
            .speak(ticket, &text, &voice, german)
            .map(tauri::ipc::Response::new)
    })
    .await
}

#[tauri::command]
fn voice_stop(voice: tauri::State<'_, voice::Voice>) {
    voice.stop();
}

/// MCP servers that other programs on this PC use (ADR 0035). Starts nothing.
#[tauri::command]
async fn mcp_list(known: tauri::State<'_, mcp::Known>) -> Result<Vec<mcp::View>, ()> {
    let known = known.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mcp::list(&mcp_scan::scan(), &secrets::OsStore, &known)
    })
    .await
    .map_err(|_| ())
}

/// Lets the pet use one of them (native yes needed) or not any more.
#[tauri::command]
async fn mcp_set(
    known: tauri::State<'_, mcp::Known>,
    id: String,
    on: bool,
    german: bool,
) -> Result<(), pc_control::Failure> {
    let known = known.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Also keeps ids that are no ids out of the credential store.
        let servers = mcp_scan::scan();
        if on {
            mcp::allow(
                &servers,
                &secrets::OsStore,
                &known,
                &id,
                german,
                |question| pc_machine::confirm(question, german),
            )
        } else if servers.iter().any(|s| s.id == id) {
            mcp::forbid(&secrets::OsStore, &known, &id)
        } else {
            Err(pc_control::Failure::Changed)
        }
    })
    .await
    .unwrap_or(Err(pc_control::Failure::Failed))
}

/// Tells both windows that web control was switched or started or ended a command.
const REMOTE_EVENT: &str = "pet-agent://pc-remote";

#[tauri::command]
fn pc_remote_status(remote: tauri::State<'_, remote::Remote>) -> remote::Status {
    remote.status()
}

/// Switches commands from the web on (native yes needed) or off (ADR 0031).
#[tauri::command]
async fn pc_set_remote(
    app: tauri::AppHandle,
    remote: tauri::State<'_, remote::Remote>,
    device: Option<String>,
    german: bool,
) -> Result<remote::Status, pc_control::Failure> {
    let remote = remote.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let done = match device {
            Some(device) => remote.switch_on(&secrets::OsStore, &device, german, |question| {
                pc_machine::confirm(question, german)
            }),
            None => remote.switch_off(&secrets::OsStore),
        };
        let _ = app.emit(REMOTE_EVENT, remote.status());
        done.map(|()| remote.status())
    })
    .await
    .unwrap_or(Err(pc_control::Failure::Failed))
}

/// Looks for a command from the web and runs it; true if there was one. The
/// WebView lends the keys of this device but never sees the command here.
#[tauri::command]
async fn pc_remote_poll(
    app: tauri::AppHandle,
    access: String,
    device: String,
    model: Option<String>,
    german: bool,
) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        let remote = app.state::<remote::Remote>().inner().clone();
        let gate = app.state::<pc_control::Gate>().inner().clone();
        let Some(api) = remote::Api::new(&remote) else {
            return false;
        };
        remote.poll(
            remote::Keys { access, device },
            &api,
            || gate.enter().is_err(),
            || {
                let _ = app.emit(REMOTE_EVENT, remote.status());
            },
            // On its own thread: an open question must not hold up other browsers.
            |browser| {
                let remote = remote.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    remote.allow_browser(&secrets::OsStore, &browser, german, |question| {
                        pc_machine::confirm(question, german)
                    })
                });
            },
            |command, line| run_from_web(&app, &gate, command, line, model.as_deref(), german),
        )
    })
    .await
    .unwrap_or(false)
}

fn run_from_web(
    app: &tauri::AppHandle,
    gate: &pc_control::Gate,
    command: &remote::Command,
    line: &remote::Line,
    model: Option<&str>,
    german: bool,
) -> remote::End {
    use remote::End;
    let mut opened = match gate.enter() {
        Ok(opened) => opened,
        Err(failure) => return End::failed(&failure),
    };
    let plan = match command.plan() {
        Ok(plan) => plan,
        Err(failure) => return End::failed(&failure),
    };
    let stop = app.state::<remote::Remote>().stop.clone();
    let trust = app.state::<trust::Level>().inner().clone();
    let pictures = app.path().picture_dir().ok();
    let pc = remote::FromWeb {
        pc: pc_machine::Machine::new(pictures, stop.clone(), trust),
        line,
    };
    let chatgpt = app.state::<Ai>().chatgpt.clone();
    let ready = chatgpt.ready();
    if !remote::needs_chatgpt(plan.as_deref(), ready) {
        let plan = plan.unwrap_or_default();
        return remote::run_plan(&pc, &mut opened, &plan, german, line);
    }
    if !ready {
        return End::Failed("not_understood".into());
    }
    // The servers allowed at this PC; the web cannot allow any (ADR 0035).
    let known = app.state::<mcp::Known>().inner().clone();
    let stopped = || stop.load(Ordering::Relaxed);
    let allowed = |id: &str| mcp::allowed(&secrets::OsStore, id);
    let mut toolbox = mcp::Toolbox::open(mcp_scan::scan(), &known, &allowed, &stopped);
    let catalogue = toolbox.catalogue();
    let schema = pet_task::schema(catalogue.is_some());
    let instructions = pet_task::instructions(catalogue.as_deref());
    let result = chatgpt.model_or_stop(model, &stop).and_then(|model| {
        pet_task::run(
            &pc,
            &mut opened,
            &mut toolbox,
            &pet_task::Wish {
                text: command.text.clone(),
                context: command.context.clone(),
            },
            german,
            |input| chatgpt.answer_or_stop(&model, &instructions, input, Some(&schema), stopped),
            |event| line.show(&event),
        )
    });
    remote::ended(result, line)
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
        .manage(remote::Remote::load(&secrets::OsStore))
        .manage(mcp::Known::default())
        .manage(Ai {
            chatgpt: Arc::new(ChatGpt::new()),
            stop: Arc::default(),
        })
        .setup(|app| {
            let folder = app.path().app_local_data_dir()?.join("voice");
            app.manage(voice::Voice::new(folder, voice::find_engine()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            launch_options,
            secret_get,
            secret_set,
            secret_delete,
            show_panel,
            quit,
            open_web_page,
            pc_status,
            pc_run,
            pc_set_trust,
            pc_remote_status,
            pc_set_remote,
            pc_remote_poll,
            mcp_list,
            mcp_set,
            ai_status,
            ai_sign_in,
            ai_sign_out,
            ai_models,
            ai_run,
            ai_chat,
            ai_stop,
            ai_usage,
            voice_status,
            voice_download,
            voice_download_stop,
            voice_remove,
            voice_speak,
            voice_stop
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

    #[test]
    fn only_known_web_pages_open() {
        let skills = super::remote::origin().map(|origin| format!("{origin}/skills"));
        assert_eq!(super::web_page("skills"), skills);
        for page in [
            "",
            "/skills",
            "https://evil.example",
            "@evil.example",
            "account",
        ] {
            assert_eq!(super::web_page(page), None);
        }
    }
}
