//! PC control prototype (ADR 0028): the pet operates Windows apps through
//! Microsoft's `winapp ui` (UI Automation).
//!
//! The WebView only names an action from a closed set. This module finds the
//! exact target, asks the user in a native dialog the WebView cannot answer,
//! and only then acts. No shell, no free command lines. Only `draw` uses places
//! on the screen, inside a window that the user has shown to ChatGPT (ADR 0029).
//! `pc_machine.rs` holds everything that touches Windows.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::pc_machine::{Machine, find_winapp};
use crate::trust::{self, Level, Trust};

/// An unanswered question expires, so a late click cannot start an old action.
const CONFIRM_TTL: Duration = Duration::from_secs(60);
/// How long a step waits for the window of an app the pet has just opened.
const APP_START: Duration = Duration::from_secs(20);
/// A step counts as following an open step within this time.
const JUST_OPENED: Duration = Duration::from_secs(60);
const VERIFY: Duration = Duration::from_secs(6);
const POLL: Duration = Duration::from_millis(500);
const MAX_NAME_CHARS: usize = 60;
const MAX_TEXT_CHARS: usize = 300;
const MAX_TITLE_CHARS: usize = 80;
/// Larger pictures are saved but not shown in the panel.
const MAX_PREVIEW_BYTES: u64 = 15 * 1024 * 1024;

const SPOTIFY: &str = "spotify";

/// Programs the pet may open and photograph but never click or type in: there,
/// typed text is a command (MASTER_PROMPT 13: no generic remote shell).
const COMMAND_APPS: &[&str] = &[
    "alacritty",
    "bash",
    "cmd",
    "conhost",
    "hyper",
    "mintty",
    "mmc",
    "openconsole",
    "powershell",
    "powershell_ise",
    "putty",
    "pwsh",
    "regedit",
    "tabby",
    "ubuntu",
    "wezterm-gui",
    "windowsterminal",
    "wsl",
];
/// Titles of the Windows "Run" box, a command line inside Explorer.
const RUN_BOX: &[&str] = &["run", "ausführen"];

/// Names people use for an app whose Start menu name depends on the language.
const ALIASES: &[&[&str]] = &[
    &["editor", "notepad", "texteditor"],
    &["rechner", "calculator", "taschenrechner"],
    &["explorer", "datei-explorer", "file explorer"],
    &["einstellungen", "settings"],
    &["vs code", "vscode", "visual studio code"],
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    /// Open an app from the Start menu.
    Open {
        app: String,
    },
    /// Start or pause the music in Spotify.
    Play,
    Pause,
    /// Press one control by its visible name.
    Click {
        app: String,
        label: String,
    },
    /// Fill one text field; `field` is its visible name.
    Type {
        app: String,
        text: String,
        #[serde(default)]
        field: Option<String>,
    },
    /// Save a picture of one window.
    Screenshot {
        app: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// Windows accepted the start request.
    Opened,
    /// The app shows the new state (player, text field).
    Done,
    /// The player was already in that state; nothing was pressed.
    Already,
    /// The control was pressed; its effect is not checked.
    Clicked,
    /// The picture is on disk.
    Saved,
    /// The mouse moved along the whole path; its effect is not checked.
    Drawn,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Report {
    outcome: Outcome,
    /// Screenshot only: where it is and, if small enough, a data URL.
    path: Option<String>,
    preview: Option<String>,
}

impl Report {
    pub fn outcome(&self) -> Outcome {
        self.outcome
    }
}

impl From<Outcome> for Report {
    fn from(outcome: Outcome) -> Self {
        Report {
            outcome,
            path: None,
            preview: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Failure {
    Unsupported,
    WinappMissing,
    Invalid,
    Busy,
    Denied,
    Expired,
    AppNotInstalled,
    AppAmbiguous,
    AppNotOpen,
    AppBlocked,
    NotFound,
    Ambiguous,
    NoField,
    FieldAmbiguous,
    Password,
    Changed,
    NotVerified,
    /// Drawing needs a fresh picture of the window first.
    NoPicture,
    /// Something lies on top of the place to draw on.
    Covered,
    /// The user stopped the task, or moved the mouse or changed windows while
    /// the pet was drawing.
    Interrupted,
    /// An MCP server (ADR 0035) does not start or answer.
    McpUnavailable,
    /// There is no such server or tool, or the pet may not use it.
    McpNoTool,
    /// The input is no JSON object, too long or cannot be shown honestly.
    McpArgs,
    /// The tool itself says that it did not work.
    McpFailed,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Status {
    supported: bool,
    winapp: bool,
    trust: Trust,
}

/// One action at a time; remembers when the pet last opened an app.
#[derive(Clone, Default)]
pub struct Gate(Arc<Mutex<Option<Instant>>>);

impl Gate {
    /// Held for a whole ChatGPT task, so that nothing else acts in between.
    pub fn enter(&self) -> Result<MutexGuard<'_, Option<Instant>>, Failure> {
        self.0.try_lock().map_err(|_| Failure::Busy)
    }
}

/// A Start menu entry. `id` is what Windows launches.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartApp {
    pub name: String,
    pub id: String,
}

/// A visible top-level window. `process` is lower case without `.exe`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Window {
    pub hwnd: u64,
    pub title: String,
    pub process: String,
}

/// Where a window is on the screen, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Frame {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Everything that touches the machine, so the rules are testable without one.
pub trait Pc {
    /// Whether a step needs a question; what is critical is decided here.
    fn asks(&self, critical: bool) -> bool;
    /// Yes/no question, native or (`remote.rs`) in the user's browser; only an
    /// explicit yes returns true.
    fn confirm(&self, text: &str, german: bool) -> bool;
    fn start_apps(&self) -> Result<Vec<StartApp>, Failure>;
    fn launch(&self, app: &StartApp) -> Result<(), Failure>;
    /// Visible windows, front to back.
    fn windows(&self) -> Vec<Window>;
    /// `winapp ui <verb> <options> --json -- <values>`; `None` when it failed
    /// or printed no JSON. Values can never be read as options.
    fn winapp(
        &self,
        verb: &str,
        options: &[&str],
        values: &[&str],
    ) -> Result<Option<Value>, Failure>;
    /// A new, unused file for a screenshot.
    fn picture_path(&self) -> Result<PathBuf, Failure>;
    /// A new, unused file for a picture that is deleted right away.
    fn passing_picture_path(&self) -> Result<PathBuf, Failure>;
    fn frame(&self, window: &Window) -> Option<Frame>;
    /// Moves the mouse along the points (screen pixels) with the button held,
    /// until the user stops it.
    fn drag(&self, window: &Window, points: &[(i32, i32)]) -> Result<(), Failure>;
    /// The user pressed Stop: nothing may be asked or done any more.
    fn stopped(&self) -> bool;
    fn now(&self) -> Instant;
    fn sleep(&self, d: Duration);
}

pub fn status(trust: Trust) -> Status {
    Status {
        supported: cfg!(windows),
        winapp: cfg!(windows) && find_winapp().is_some(),
        trust,
    }
}

pub fn run(
    gate: &Gate,
    pictures: Option<PathBuf>,
    trust: Level,
    action: &Action,
    german: bool,
) -> Result<Report, Failure> {
    let mut opened = gate.enter()?;
    if !cfg!(windows) {
        return Err(Failure::Unsupported);
    }
    if !matches!(action, Action::Open { .. }) && find_winapp().is_none() {
        return Err(Failure::WinappMissing);
    }
    perform(
        &Machine::new(pictures, Arc::default(), trust),
        &mut opened,
        action,
        german,
    )
}

/// Finds the target, asks if the level of trust wants it, acts. Nothing before the question changes anything.
pub fn perform(
    pc: &impl Pc,
    opened: &mut Option<Instant>,
    action: &Action,
    german: bool,
) -> Result<Report, Failure> {
    validate(action)?;
    let patience = patience(pc, *opened);
    match action {
        Action::Open { app } => {
            let found = find_app(&pc.start_apps()?, app)?;
            let name = shown(&found.name);
            ask(
                pc,
                trust::critical_app(&found.name),
                german,
                pick(
                    german,
                    format!("Darf dein Pet „{name}“ öffnen?"),
                    format!("May your pet open “{name}”?"),
                ),
            )?;
            pc.launch(&found)?;
            *opened = Some(pc.now());
            Ok(Outcome::Opened.into())
        }
        Action::Play => set_playing(pc, patience, true, german).map(Report::from),
        Action::Pause => set_playing(pc, patience, false, german).map(Report::from),
        Action::Click { app, label } => {
            let window = wait_for_window(pc, app, patience)?;
            click(pc, &window, label, patience, german).map(Report::from)
        }
        Action::Type { app, text, field } => {
            let window = wait_for_window(pc, app, patience)?;
            fill(pc, &window, text, field.as_deref(), patience, german).map(Report::from)
        }
        Action::Screenshot { app } => {
            let window = wait_for_window(pc, app, patience)?;
            screenshot(pc, &window, german)
        }
    }
}

/// How long to wait for a window: a just opened app gets time to start.
fn patience(pc: &impl Pc, opened: Option<Instant>) -> Duration {
    match opened {
        Some(at) if pc.now().duration_since(at) < JUST_OPENED => APP_START,
        _ => Duration::ZERO,
    }
}

fn pick(german: bool, de: String, en: String) -> String {
    if german { de } else { en }
}

fn unless_stopped(pc: &impl Pc) -> Result<(), Failure> {
    if pc.stopped() {
        Err(Failure::Interrupted)
    } else {
        Ok(())
    }
}

/// Dialog texts are built in Rust and not in the WebView (and so not in
/// `packages/i18n`), so that the question always matches the action.
pub fn ask(pc: &impl Pc, critical: bool, german: bool, question: String) -> Result<(), Failure> {
    unless_stopped(pc)?;
    if !pc.asks(critical) {
        return Ok(());
    }
    let asked = pc.now();
    let yes = pc.confirm(&question, german);
    if pc.now().duration_since(asked) > CONFIRM_TTL {
        return Err(Failure::Expired);
    }
    if !yes {
        return Err(Failure::Denied);
    }
    // Stopped while the question was open: the late yes no longer counts.
    unless_stopped(pc)
}

/// Asks about an action in a window, naming the window that will be used, and
/// makes sure afterwards that it is still the same one. A new title means a new
/// page or document, which only `any_title` (a player changing songs) accepts.
fn ask_in(
    pc: &impl Pc,
    window: &Window,
    any_title: bool,
    critical: bool,
    german: bool,
    [de, en]: [String; 2],
) -> Result<(), Failure> {
    let title = shown(&window.title);
    let process = shown(&window.process);
    ask(
        pc,
        critical || trust::sensitive(window),
        german,
        pick(
            german,
            format!("{de}\n\nFenster: {title}\nProgramm: {process}.exe"),
            format!("{en}\n\nWindow: {title}\nProgram: {process}.exe"),
        ),
    )?;
    // Windows reuses handles.
    let same = pc.windows().iter().any(|w| {
        w.hwnd == window.hwnd
            && w.process == window.process
            && (any_title || w.title == window.title)
    });
    if same { Ok(()) } else { Err(Failure::Changed) }
}

/// Characters that are invisible or reorder text could disguise a question.
pub fn deceptive(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

/// Foreign text (window titles, app names) as the dialog shows it.
pub fn shown(text: &str) -> String {
    let clean: String = text.chars().filter(|c| !deceptive(*c)).collect();
    if clean.chars().count() <= MAX_TITLE_CHARS {
        return clean;
    }
    clean.chars().take(MAX_TITLE_CHARS).chain(['…']).collect()
}

fn validate(action: &Action) -> Result<(), Failure> {
    let name = |s: &str| {
        !s.is_empty()
            && s.chars().count() <= MAX_NAME_CHARS
            && s.trim() == s
            && !s.chars().any(deceptive)
    };
    let ok = match action {
        Action::Play | Action::Pause => true,
        Action::Open { app } | Action::Screenshot { app } => name(app),
        Action::Click { app, label } => name(app) && name(label),
        Action::Type { app, text, field } => {
            name(app)
                && field.as_deref().is_none_or(name)
                && !text.trim().is_empty()
                && text.chars().count() <= MAX_TEXT_CHARS
                && !text.chars().any(deceptive)
        }
    };
    if ok { Ok(()) } else { Err(Failure::Invalid) }
}

/// The name itself plus its known other names, lower case.
fn names(app: &str) -> Vec<String> {
    let app = app.to_lowercase();
    match ALIASES.iter().find(|group| group.contains(&app.as_str())) {
        Some(group) => group.iter().map(|s| s.to_string()).collect(),
        None => vec![app],
    }
}

/// "chrome" is a word in "google chrome", "note" is none in "notepad".
fn has_words(text: &str, words: &str) -> bool {
    text.match_indices(words).any(|(i, _)| {
        let before = text[..i].chars().next_back();
        let after = text[i + words.len()..].chars().next();
        !before.is_some_and(char::is_alphanumeric) && !after.is_some_and(char::is_alphanumeric)
    })
}

/// The name as asked, then its other names, then a part of the name.
fn find_app(apps: &[StartApp], wanted: &str) -> Result<StartApp, Failure> {
    let wanted = wanted.to_lowercase();
    let names = names(&wanted);
    let tiers: [&dyn Fn(&str) -> bool; 3] = [
        &|name| name == wanted,
        &|name| names.iter().any(|n| n == name),
        &|name| {
            // An uninstaller only runs when it is named in full.
            !name.contains("uninstall")
                && !name.contains("deinstall")
                && names.iter().any(|n| has_words(name, n))
        },
    ];
    for tier in tiers {
        let mut hits = apps.iter().filter(|a| tier(&a.name.to_lowercase()));
        if let Some(first) = hits.next() {
            return if hits.all(|a| a.id == first.id) {
                Ok(first.clone())
            } else {
                Err(Failure::AppAmbiguous)
            };
        }
    }
    Err(Failure::AppNotInstalled)
}

/// Program name first, then the app part at the end of a title ("Song - App").
/// A web page only controls the start of its browser's title.
fn find_window(windows: &[Window], wanted: &str) -> Result<Option<Window>, Failure> {
    let names = names(wanted);
    let app_part = |w: &Window| {
        let title = w.title.to_lowercase();
        let last = title.rsplit(['-', '–', '—', '|']);
        last.map(str::trim)
            .find(|s| !s.is_empty())
            .unwrap_or("")
            .to_string()
    };
    let tiers: [&dyn Fn(&Window) -> bool; 4] = [
        &|w| names.iter().any(|n| w.process == n.replace(' ', "")),
        &|w| names.contains(&w.title.to_lowercase()),
        &|w| names.contains(&app_part(w)),
        &|w| {
            names
                .iter()
                .any(|n| has_words(&app_part(w), n) || has_words(&w.process, n))
        },
    ];
    for tier in tiers {
        let hits: Vec<&Window> = windows.iter().filter(|w| tier(w)).collect();
        if let Some(front) = hits.first() {
            // Several windows of one program: the frontmost, which the dialog names.
            return if hits.iter().all(|w| w.process == front.process) {
                Ok(Some((*front).clone()))
            } else {
                Err(Failure::AppAmbiguous)
            };
        }
    }
    Ok(None)
}

fn wait_for_window(pc: &impl Pc, app: &str, patience: Duration) -> Result<Window, Failure> {
    let start = pc.now();
    loop {
        unless_stopped(pc)?;
        if let Some(window) = find_window(&pc.windows(), app)? {
            return Ok(window);
        }
        if pc.now().duration_since(start) >= patience {
            return Err(Failure::AppNotOpen);
        }
        pc.sleep(POLL);
    }
}

/// Clicking and typing are refused where text is a command, and in the pet
/// itself, which must not answer its own questions.
fn may_operate(window: &Window) -> Result<(), Failure> {
    let title = window.title.trim().to_lowercase();
    let blocked = COMMAND_APPS.contains(&window.process.as_str())
        || window.process.starts_with("pet-agent")
        || window.process.is_empty()
        || (window.process == "explorer" && RUN_BOX.contains(&title.as_str()));
    if blocked {
        Err(Failure::AppBlocked)
    } else {
        Ok(())
    }
}

struct Control {
    selector: String,
    y: f64,
}

fn usable(m: &Value) -> Option<Control> {
    if m["isEnabled"] != true || m["isOffscreen"] == true {
        return None;
    }
    Some(Control {
        selector: m["selector"].as_str()?.into(),
        y: m["y"].as_f64().unwrap_or(0.0),
    })
}

/// `winapp ui search` in one window; an empty label lists a whole type.
fn search(
    pc: &impl Pc,
    window: &Window,
    label: &str,
    control_type: Option<&str>,
) -> Result<Vec<Value>, Failure> {
    let hwnd = window.hwnd.to_string();
    let mut options = vec!["-w", &hwnd, "--max", "200"];
    if let Some(t) = control_type {
        options.extend(["--type", t]);
    }
    let values: &[&str] = if label.is_empty() { &[] } else { &[label] };
    let found = pc.winapp("search", &options, values)?;
    let mut matches = found
        .and_then(|v| v["matches"].as_array().cloned())
        .unwrap_or_default();
    if !label.is_empty() {
        // winapp also matches substrings ("Play" in "Playlist").
        let wanted = label.to_lowercase();
        matches.retain(|m| m["name"].as_str().map(str::to_lowercase).as_deref() == Some(&wanted));
    }
    Ok(matches)
}

fn unique(controls: impl Iterator<Item = Control>) -> Vec<Control> {
    let mut out: Vec<Control> = Vec::new();
    for c in controls {
        if out.iter().all(|o| o.selector != c.selector) {
            out.push(c);
        }
    }
    out
}

/// Enabled, visible controls with exactly this name that can be pressed.
fn controls(
    pc: &impl Pc,
    window: &Window,
    label: &str,
    control_type: Option<&str>,
) -> Result<Vec<Control>, Failure> {
    let matches = search(pc, window, label, control_type)?;
    Ok(unique(matches.iter().filter_map(|m| {
        // A text inside a button is pressed via the button.
        usable(if m["isInvokable"] == true {
            m
        } else {
            &m["invokableAncestor"]
        })
    })))
}

fn press(pc: &impl Pc, window: &Window, control: &Control) -> Result<(), Failure> {
    unless_stopped(pc)?;
    let hwnd = window.hwnd.to_string();
    match pc.winapp("invoke", &["-w", &hwnd], &[&control.selector])? {
        Some(_) => Ok(()),
        None => Err(Failure::Failed),
    }
}

/// Repeats a lookup while a just opened app is still building its window.
fn patiently<T>(
    pc: &impl Pc,
    patience: Duration,
    empty: Failure,
    mut look: impl FnMut() -> Result<Vec<T>, Failure>,
) -> Result<Vec<T>, Failure> {
    let start = pc.now();
    loop {
        unless_stopped(pc)?;
        let found = look()?;
        if !found.is_empty() {
            return Ok(found);
        }
        if pc.now().duration_since(start) >= patience {
            return Err(empty);
        }
        pc.sleep(POLL);
    }
}

fn click(
    pc: &impl Pc,
    window: &Window,
    label: &str,
    patience: Duration,
    german: bool,
) -> Result<Outcome, Failure> {
    may_operate(window)?;
    let found = patiently(pc, patience.min(VERIFY), Failure::NotFound, || {
        controls(pc, window, label, None)
    })?;
    // Guessing between two controls could press the wrong one.
    let [one] = found.as_slice() else {
        return Err(Failure::Ambiguous);
    };
    ask_in(
        pc,
        window,
        false,
        trust::critical_label(label),
        german,
        [
            format!("Darf dein Pet auf „{label}“ klicken?"),
            format!("May your pet click “{label}”?"),
        ],
    )?;
    // A toggle may have turned into its opposite while the question was open.
    still_only(one, &controls(pc, window, label, None)?)?;
    press(pc, window, one).map(|()| Outcome::Clicked)
}

/// The control the user agreed to is still the only one with that name.
fn still_only(approved: &Control, now: &[Control]) -> Result<(), Failure> {
    match now {
        [one] if one.selector == approved.selector => Ok(()),
        _ => Err(Failure::Changed),
    }
}

/// Text fields: by name, or the only one in the window.
fn fields(pc: &impl Pc, window: &Window, name: Option<&str>) -> Result<Vec<Control>, Failure> {
    let label = name.unwrap_or("");
    let mut editable = Vec::new();
    let mut documents = Vec::new();
    for control_type in ["Edit", "ComboBox", "Document"] {
        for m in search(pc, window, label, Some(control_type))? {
            if m["isEditable"] == true {
                editable.push(m);
            } else if control_type == "Document" {
                // Rich text editors do not say whether they are writable.
                documents.push(m);
            }
        }
    }
    let found = if editable.is_empty() {
        documents
    } else {
        editable
    };
    Ok(unique(found.iter().filter_map(usable)))
}

fn read(pc: &impl Pc, window: &Window, field: &Control) -> Result<String, Failure> {
    let hwnd = window.hwnd.to_string();
    let v = pc.winapp("get-value", &["-w", &hwnd], &[&field.selector])?;
    let text = v.as_ref().and_then(|v| v["text"].as_str());
    text.map(str::to_string).ok_or(Failure::Failed)
}

fn refuse_password(pc: &impl Pc, window: &Window, field: &Control) -> Result<(), Failure> {
    let hwnd = window.hwnd.to_string();
    let options = ["-w", &hwnd, "--property", "IsPassword"];
    let property = pc.winapp("get-property", &options, &[&field.selector])?;
    // Unknown counts as a password field.
    let password = property
        .as_ref()
        .and_then(|v| v["properties"]["IsPassword"].as_str());
    if password.is_some_and(|p| p.eq_ignore_ascii_case("false")) {
        Ok(())
    } else {
        Err(Failure::Password)
    }
}

fn fill(
    pc: &impl Pc,
    window: &Window,
    text: &str,
    name: Option<&str>,
    patience: Duration,
    german: bool,
) -> Result<Outcome, Failure> {
    may_operate(window)?;
    let found = patiently(pc, patience.min(VERIFY), Failure::NoField, || {
        fields(pc, window, name)
    })?;
    let [field] = found.as_slice() else {
        return Err(Failure::FieldAmbiguous);
    };
    refuse_password(pc, window, field)?;
    let before = read(pc, window, field)?;
    let (mut de, mut en) = match name {
        Some(n) => (
            format!("Darf dein Pet in das Feld „{n}“ schreiben?\n\n{text}"),
            format!("May your pet write into the field “{n}”?\n\n{text}"),
        ),
        None => (
            format!("Darf dein Pet das schreiben?\n\n{text}"),
            format!("May your pet write this?\n\n{text}"),
        ),
    };
    let replaces = !before.trim().is_empty();
    if replaces {
        de += "\n\nACHTUNG: Der Text, der jetzt dort steht, wird ersetzt.";
        en += "\n\nCAUTION: The text that is there now will be replaced.";
    }
    ask_in(pc, window, false, replaces, german, [de, en])?;
    still_only(field, &fields(pc, window, name)?)?;
    refuse_password(pc, window, field)?;
    // The user may have typed there meanwhile; that was not part of the question.
    if read(pc, window, field)? != before {
        return Err(Failure::Changed);
    }
    unless_stopped(pc)?;
    let hwnd = window.hwnd.to_string();
    if pc
        .winapp("set-value", &["-w", &hwnd], &[&field.selector, text])?
        .is_none()
    {
        return Err(Failure::Failed);
    }
    if read(pc, window, field)?.trim_end() == text.trim_end() {
        Ok(Outcome::Done)
    } else {
        Err(Failure::NotVerified)
    }
}

fn screenshot(pc: &impl Pc, window: &Window, german: bool) -> Result<Report, Failure> {
    let path = pc.picture_path()?;
    let folder = path.parent().map(|p| p.display().to_string());
    let folder = folder.unwrap_or_default();
    ask_in(
        pc,
        window,
        false,
        false,
        german,
        [
            format!("Darf dein Pet einen Screenshot machen und hier speichern?\n{folder}"),
            format!("May your pet take a screenshot and save it here?\n{folder}"),
        ],
    )?;
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder).map_err(|_| Failure::Failed)?;
    }
    let file = path.display().to_string();
    let hwnd = window.hwnd.to_string();
    let taken = pc.winapp("screenshot", &["-w", &hwnd, "--output", &file], &[]);
    if !matches!(taken, Ok(Some(_))) {
        // Perhaps half written.
        let _ = std::fs::remove_file(&path);
        return Err(taken.err().unwrap_or(Failure::Failed));
    }
    Ok(Report {
        outcome: Outcome::Saved,
        preview: preview(&path)?,
        path: Some(file),
    })
}

/// The picture as a data URL, or `None` when it is too large to show.
fn preview(path: &Path) -> Result<Option<String>, Failure> {
    let size = path.metadata().map_err(|_| Failure::Failed)?.len();
    if size > MAX_PREVIEW_BYTES {
        return Ok(None);
    }
    let bytes = std::fs::read(path).map_err(|_| Failure::Failed)?;
    if !bytes.starts_with(b"\x89PNG") {
        return Err(Failure::Failed);
    }
    Ok(Some(data_url(&bytes)))
}

fn data_url(png: &[u8]) -> String {
    use base64::Engine;
    let data = base64::engine::general_purpose::STANDARD.encode(png);
    format!("data:image/png;base64,{data}")
}

/// A window as ChatGPT saw it; drawing is only allowed in there.
#[derive(Debug, Clone, PartialEq)]
pub struct Seen {
    window: Window,
    frame: Frame,
}

impl Seen {
    /// Drawing units: the window is always 1000 wide, a unit is as high as wide.
    pub fn high(&self) -> f64 {
        UNITS_WIDE * f64::from(self.frame.height) / f64::from(self.frame.width)
    }
}

pub struct Look {
    /// `None` when places in the picture do not match places in the window.
    pub seen: Option<Seen>,
    /// PNG as a data URL.
    pub image: String,
    /// Names of the controls that can be clicked or filled.
    pub controls: Vec<String>,
}

pub const UNITS_WIDE: f64 = 1000.0;
const MAX_POINTS: usize = 400;
const MAX_CONTROLS: usize = 120;

/// Takes a picture of a window for ChatGPT. The question says where it goes.
pub fn look(
    pc: &impl Pc,
    opened: Option<Instant>,
    app: &str,
    german: bool,
) -> Result<Look, Failure> {
    validate(&Action::Screenshot { app: app.into() })?;
    let window = wait_for_window(pc, app, patience(pc, opened))?;
    ask_in(
        pc,
        &window,
        false,
        false,
        german,
        ["Darf dein Pet ein Bild von diesem Fenster machen und an ChatGPT (OpenAI) schicken, zusammen mit den Namen der Schaltflächen?".into(),
        "May your pet take a picture of this window and send it to ChatGPT (OpenAI), together with the names of its buttons?".into()],
    )?;
    let frame = pc.frame(&window);
    let path = pc.passing_picture_path()?;
    let file = path.display().to_string();
    let hwnd = window.hwnd.to_string();
    let taken = pc.winapp("screenshot", &["-w", &hwnd, "--output", &file], &[]);
    let picture = std::fs::read(&path);
    let _ = std::fs::remove_file(&path);
    taken?.ok_or(Failure::Failed)?;
    let picture = picture.map_err(|_| Failure::Failed)?;
    if picture.len() as u64 > MAX_PREVIEW_BYTES {
        return Err(Failure::Failed);
    }
    let (width, height) = png_size(&picture).ok_or(Failure::Failed)?;
    // With a dialog open, winapp puts several windows side by side in one picture.
    let same_shape = |f: &Frame| {
        f.width > 0 && f.height > 0 && {
            let shape = f64::from(f.width) / f64::from(f.height);
            (width / height / shape - 1.0).abs() < 0.03
        }
    };
    let seen = frame.filter(same_shape).map(|frame| Seen { window, frame });
    let options = [
        "-w",
        &hwnd,
        "--interactive",
        "--hide-disabled",
        "--hide-offscreen",
    ];
    // Without the names the picture still helps.
    let tree = pc.winapp("inspect", &options, &[]).ok().flatten();
    let mut controls = Vec::new();
    if let Some(tree) = tree {
        control_names(&tree, &mut controls);
    }
    Ok(Look {
        seen,
        image: data_url(&picture),
        controls,
    })
}

/// Width and height from the PNG header.
fn png_size(png: &[u8]) -> Option<(f64, f64)> {
    let header = png.strip_prefix(b"\x89PNG\r\n\x1a\n")?;
    let number = |at: usize| Some(u32::from_be_bytes(header.get(at..at + 4)?.try_into().ok()?));
    let (width, height) = (number(8)?, number(12)?);
    (width > 0 && height > 0).then_some((width.into(), height.into()))
}

fn control_names(tree: &Value, out: &mut Vec<String>) {
    match tree {
        Value::Array(items) => items.iter().for_each(|v| control_names(v, out)),
        Value::Object(map) => {
            if let (Some(kind), Some(name)) = (tree["type"].as_str(), tree["name"].as_str()) {
                let entry = format!("{kind}: {name}");
                let short = !name.trim().is_empty() && name.chars().count() <= MAX_NAME_CHARS;
                if short && out.len() < MAX_CONTROLS && !out.contains(&entry) {
                    out.push(entry);
                }
            }
            for key in ["windows", "elements", "children"] {
                if let Some(inner) = map.get(key) {
                    control_names(inner, out);
                }
            }
        }
        _ => {}
    }
}

/// Holds the mouse button and moves along `path` (drawing units) in the window
/// that ChatGPT has seen. `what` is ChatGPT's own word for it and shown as such.
pub fn draw(
    pc: &impl Pc,
    seen: Option<&Seen>,
    path: &[(f64, f64)],
    what: &str,
    german: bool,
) -> Result<Outcome, Failure> {
    let Seen { window, frame } = seen.ok_or(Failure::NoPicture)?;
    may_operate(window)?;
    // There, a dragged thing is a moved or deleted file.
    if window.process == "explorer" {
        return Err(Failure::AppBlocked);
    }
    let high = seen.map_or(0.0, Seen::high);
    let inside = |(x, y): &(f64, f64)| (0.0..=UNITS_WIDE).contains(x) && (0.0..=high).contains(y);
    if !(2..=MAX_POINTS).contains(&path.len()) || !path.iter().all(inside) {
        return Err(Failure::Invalid);
    }
    let pixel = f64::from(frame.width) / UNITS_WIDE;
    let points: Vec<(i32, i32)> = path
        .iter()
        .map(|(x, y)| {
            (
                frame.x + ((x * pixel) as i32).min(frame.width - 1),
                frame.y + ((y * pixel) as i32).min(frame.height - 1),
            )
        })
        .collect();
    // Without movement this would be a click on an unnamed place.
    if points.iter().all(|p| *p == points[0]) {
        return Err(Failure::Invalid);
    }
    let what = shown(what);
    ask_in(
        pc,
        window,
        false,
        !trust::draws(window),
        german,
        [
            format!(
                "Darf dein Pet hier die Maus mit gedrückter Taste bewegen (zeichnen oder ziehen)? Lass die Maus so lange los.\n\nChatGPT schreibt dazu: „{what}“"
            ),
            format!(
                "May your pet move the mouse here with the button held (draw or drag)? Please leave the mouse alone meanwhile.\n\nChatGPT says: “{what}”"
            ),
        ],
    )?;
    if pc.frame(window) != Some(*frame) {
        return Err(Failure::Changed);
    }
    pc.drag(window, &points).map(|()| Outcome::Drawn)
}

/// Accessible names of Spotify's play/pause button in German and English.
const PLAY: &[&str] = &["Play", "Wiedergabe", "Wiedergeben", "Abspielen"];
const PAUSE: &[&str] = &["Pause", "Pausieren", "Anhalten"];

/// The player bar sits at the bottom of the window, so of several equally
/// named buttons (a playlist has its own) the lowest one is the player's.
fn player_button(
    pc: &impl Pc,
    window: &Window,
    labels: &[&str],
) -> Result<Option<Control>, Failure> {
    let mut all = Vec::new();
    for label in labels {
        all.extend(controls(pc, window, label, Some("Button"))?);
    }
    Ok(all.into_iter().max_by(|a, b| a.y.total_cmp(&b.y)))
}

/// Only the real program, never a browser tab called "Spotify".
fn spotify_window(pc: &impl Pc, patience: Duration) -> Result<Window, Failure> {
    let start = pc.now();
    loop {
        unless_stopped(pc)?;
        if let Some(w) = pc.windows().into_iter().find(|w| w.process == SPOTIFY) {
            return Ok(w);
        }
        if pc.now().duration_since(start) >= patience {
            return Err(Failure::AppNotOpen);
        }
        pc.sleep(POLL);
    }
}

fn set_playing(
    pc: &impl Pc,
    patience: Duration,
    play: bool,
    german: bool,
) -> Result<Outcome, Failure> {
    let window = spotify_window(pc, patience)?;
    let (wanted, reached) = if play { (PLAY, PAUSE) } else { (PAUSE, PLAY) };
    // Lower button wins: it is the one in the player bar.
    let is_reached = |go: &Option<Control>, there: &Option<Control>| match (go, there) {
        (Some(g), Some(t)) => t.y > g.y,
        (None, Some(_)) => true,
        _ => false,
    };
    let look = || -> Result<Vec<(Option<Control>, bool)>, Failure> {
        let go = player_button(pc, &window, wanted)?;
        let there = player_button(pc, &window, reached)?;
        let done = is_reached(&go, &there);
        Ok(if go.is_some() || done {
            vec![(go, done)]
        } else {
            vec![]
        })
    };
    if patiently(pc, patience, Failure::NotFound, look)?[0].1 {
        return Ok(Outcome::Already);
    }
    let (de, en) = if play {
        (
            "Darf dein Pet die Musik starten?",
            "May your pet start the music?",
        )
    } else {
        (
            "Darf dein Pet die Musik pausieren?",
            "May your pet pause the music?",
        )
    };
    ask_in(pc, &window, true, false, german, [de.into(), en.into()])?;
    // Look again: the player may have changed while the question was open.
    let (button, done) = patiently(pc, Duration::ZERO, Failure::NotFound, look)?.remove(0);
    if done {
        return Ok(Outcome::Already);
    }
    press(pc, &window, &button.ok_or(Failure::NotFound)?)?;

    let pressed = pc.now();
    loop {
        if look()?.first().is_some_and(|(_, done)| *done) {
            return Ok(Outcome::Done);
        }
        if pc.now().duration_since(pressed) >= VERIFY {
            return Err(Failure::NotVerified);
        }
        pc.sleep(POLL);
    }
}

#[cfg(test)]
#[path = "pc_control_tests.rs"]
pub(crate) mod tests;
