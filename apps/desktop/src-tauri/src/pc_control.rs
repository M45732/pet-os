//! PC control prototype (ADR 0028): the pet operates allowlisted Windows apps
//! through Microsoft's `winapp ui` (UI Automation).
//!
//! The WebView only names an action from a closed set. This module validates it,
//! asks the user in a native dialog the WebView cannot answer, and only then
//! acts. No shell, no free command lines, no coordinates, no typing.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// An unanswered question expires, so a late click cannot start an old action.
const CONFIRM_TTL: Duration = Duration::from_secs(60);
const APP_START: Duration = Duration::from_secs(20);
const VERIFY: Duration = Duration::from_secs(6);
const POLL: Duration = Duration::from_millis(500);
const CALL_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_LABEL_CHARS: usize = 60;

/// Apps the pet may touch. Extending this list is a code change on purpose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum App {
    Spotify,
    Notepad,
    Calculator,
}

impl App {
    fn title(self, german: bool) -> &'static str {
        match (self, german) {
            (App::Spotify, _) => "Spotify",
            (App::Notepad, true) => "Editor",
            (App::Notepad, false) => "Notepad",
            (App::Calculator, true) => "Rechner",
            (App::Calculator, false) => "Calculator",
        }
    }

    /// Target for `winapp ui -a`.
    fn query(self) -> &'static str {
        match self {
            App::Spotify => "spotify",
            App::Notepad => "notepad",
            App::Calculator => "calculator",
        }
    }

    /// `-a` also matches window titles (a browser tab called "Spotify"), so the
    /// process winapp resolved must be one of these before anything is touched.
    fn processes(self) -> &'static [&'static str] {
        match self {
            App::Spotify => &["spotify"],
            App::Notepad => &["notepad"],
            // Packaged app: its window belongs to the frame host.
            App::Calculator => &["calculatorapp", "applicationframehost"],
        }
    }

    /// Fixed launch target: a URI scheme or an absolute path, never user input.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn target(self) -> String {
        match self {
            App::Spotify => "spotify:".into(),
            App::Calculator => "calculator:".into(),
            App::Notepad => {
                let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
                format!(r"{root}\System32\notepad.exe")
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    Open {
        app: App,
    },
    /// Start or pause the music in Spotify.
    Play,
    Pause,
    /// Press one control by its visible name.
    Click {
        app: App,
        label: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// Windows accepted the start request.
    Opened,
    /// The player shows the new state.
    Done,
    /// The player was already in that state; nothing was pressed.
    Already,
    /// The control was pressed; its effect is not checked.
    Clicked,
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
    AppNotOpen,
    NotFound,
    Ambiguous,
    NotVerified,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Status {
    supported: bool,
    winapp: bool,
}

/// One action at a time.
#[derive(Clone, Default)]
pub struct Gate(Arc<Mutex<()>>);

/// Everything that touches the machine, so the rules are testable without one.
pub trait Pc {
    /// Native yes/no question; only an explicit yes returns true.
    fn confirm(&self, text: &str, german: bool) -> bool;
    fn open(&self, app: App) -> Result<(), Failure>;
    /// `winapp ui <args> --json`; `None` when it failed or printed no JSON.
    fn winapp(&self, args: &[&str]) -> Result<Option<Value>, Failure>;
    fn now(&self) -> Instant;
    fn sleep(&self, d: Duration);
}

pub fn status() -> Status {
    Status {
        supported: cfg!(windows),
        winapp: cfg!(windows) && find_winapp().is_some(),
    }
}

pub fn run(gate: &Gate, action: &Action, german: bool) -> Result<Outcome, Failure> {
    let Ok(_running) = gate.0.try_lock() else {
        return Err(Failure::Busy);
    };
    if !cfg!(windows) {
        return Err(Failure::Unsupported);
    }
    if !matches!(action, Action::Open { .. }) && find_winapp().is_none() {
        return Err(Failure::WinappMissing);
    }
    confirm_and_run(&Machine, action, german)
}

pub fn confirm_and_run(pc: &impl Pc, action: &Action, german: bool) -> Result<Outcome, Failure> {
    validate(action)?;
    let asked = pc.now();
    if !pc.confirm(&question(action, german), german) {
        return Err(Failure::Denied);
    }
    if pc.now().duration_since(asked) > CONFIRM_TTL {
        return Err(Failure::Expired);
    }
    match action {
        Action::Open { app } => pc.open(*app).map(|()| Outcome::Opened),
        Action::Play => set_playing(pc, true),
        Action::Pause => set_playing(pc, false),
        Action::Click { app, label } => click(pc, *app, label),
    }
}

/// Labels reach winapp as one argument. A leading letter or digit rules out
/// options (`--x`) and response files (`@x`); control characters could also
/// disguise the question in the dialog.
fn validate(action: &Action) -> Result<(), Failure> {
    let Action::Click { label, .. } = action else {
        return Ok(());
    };
    let ok = label.chars().count() <= MAX_LABEL_CHARS
        && label.chars().next().is_some_and(char::is_alphanumeric)
        && label.trim() == label
        && !label.chars().any(|c| {
            c.is_control() || matches!(c, '"' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
        });
    if ok { Ok(()) } else { Err(Failure::Invalid) }
}

/// Dialog text. Built here and not in the WebView (and so not in
/// `packages/i18n`), so that the question always matches the action.
fn question(action: &Action, german: bool) -> String {
    match (action, german) {
        (Action::Open { app }, true) => format!("Darf dein Pet {} öffnen?", app.title(true)),
        (Action::Open { app }, false) => format!("May your pet open {}?", app.title(false)),
        (Action::Play, true) => "Darf dein Pet in Spotify die Musik starten?".into(),
        (Action::Play, false) => "May your pet start the music in Spotify?".into(),
        (Action::Pause, true) => "Darf dein Pet in Spotify die Musik pausieren?".into(),
        (Action::Pause, false) => "May your pet pause the music in Spotify?".into(),
        (Action::Click { app, label }, true) => {
            format!(
                "Darf dein Pet in {} auf \"{label}\" klicken?",
                app.title(true)
            )
        }
        (Action::Click { app, label }, false) => {
            format!("May your pet click \"{label}\" in {}?", app.title(false))
        }
    }
}

/// Waits for the app's window and returns its handle, which pins all later
/// calls to exactly this window.
fn wait_for_window(pc: &impl Pc, app: App, patience: Duration) -> Result<String, Failure> {
    let start = pc.now();
    loop {
        if let Some(v) = pc.winapp(&["status", "-a", app.query()])? {
            let process = v["processName"].as_str().unwrap_or("").to_lowercase();
            let process = process.strip_suffix(".exe").unwrap_or(&process);
            let hwnd = v["hwnd"].as_u64().unwrap_or(0);
            if hwnd != 0 && app.processes().contains(&process) {
                return Ok(hwnd.to_string());
            }
        }
        if pc.now().duration_since(start) >= patience {
            return Err(Failure::AppNotOpen);
        }
        pc.sleep(POLL);
    }
}

struct Control {
    selector: String,
    y: f64,
}

/// Enabled, visible controls whose name equals `label` (ignoring case).
/// winapp's own text search also matches substrings ("Play" in "Playlist").
fn controls(
    pc: &impl Pc,
    hwnd: &str,
    label: &str,
    buttons_only: bool,
) -> Result<Vec<Control>, Failure> {
    let mut args = vec!["search", label, "-w", hwnd, "--max", "200"];
    if buttons_only {
        args.extend(["--type", "Button"]);
    }
    let Some(found) = pc.winapp(&args)? else {
        return Ok(Vec::new());
    };
    let wanted = label.to_lowercase();
    let mut out: Vec<Control> = Vec::new();
    for m in found["matches"].as_array().into_iter().flatten() {
        if m["name"].as_str().map(str::to_lowercase).as_deref() != Some(&wanted) {
            continue;
        }
        // A text inside a button is pressed via the button.
        let target = if m["isInvokable"] == true {
            m
        } else {
            &m["invokableAncestor"]
        };
        if target["isEnabled"] != true || target["isOffscreen"] == true {
            continue;
        }
        let Some(selector) = target["selector"].as_str() else {
            continue;
        };
        if out.iter().all(|c| c.selector != selector) {
            out.push(Control {
                selector: selector.into(),
                y: target["y"].as_f64().unwrap_or(0.0),
            });
        }
    }
    Ok(out)
}

fn press(pc: &impl Pc, hwnd: &str, control: &Control) -> Result<(), Failure> {
    match pc.winapp(&["invoke", &control.selector, "-w", hwnd])? {
        Some(_) => Ok(()),
        None => Err(Failure::Failed),
    }
}

fn click(pc: &impl Pc, app: App, label: &str) -> Result<Outcome, Failure> {
    // The app may still be starting when the click follows an open step.
    let hwnd = wait_for_window(pc, app, APP_START)?;
    let start = pc.now();
    loop {
        match controls(pc, &hwnd, label, false)?.as_slice() {
            [] if pc.now().duration_since(start) < VERIFY => pc.sleep(POLL),
            [] => return Err(Failure::NotFound),
            [one] => return press(pc, &hwnd, one).map(|()| Outcome::Clicked),
            // Guessing between two controls could press the wrong one.
            _ => return Err(Failure::Ambiguous),
        }
    }
}

/// Accessible names of Spotify's play/pause button in German and English.
const PLAY: &[&str] = &["Play", "Wiedergabe", "Wiedergeben", "Abspielen"];
const PAUSE: &[&str] = &["Pause", "Pausieren", "Anhalten"];

/// The player bar sits at the bottom of the window, so of several equally
/// named buttons (a playlist has its own) the lowest one is the player's.
fn player_button(pc: &impl Pc, hwnd: &str, labels: &[&str]) -> Result<Option<Control>, Failure> {
    let mut all = Vec::new();
    for label in labels {
        all.extend(controls(pc, hwnd, label, true)?);
    }
    Ok(all.into_iter().max_by(|a, b| a.y.total_cmp(&b.y)))
}

fn set_playing(pc: &impl Pc, play: bool) -> Result<Outcome, Failure> {
    // Playing may follow right after opening the app; pausing never does.
    let patience = if play { APP_START } else { Duration::ZERO };
    let hwnd = wait_for_window(pc, App::Spotify, patience)?;
    let (wanted, reached) = if play { (PLAY, PAUSE) } else { (PAUSE, PLAY) };

    let start = pc.now();
    let button = loop {
        let go = player_button(pc, &hwnd, wanted)?;
        let there = player_button(pc, &hwnd, reached)?;
        match (go, there) {
            // Lower button wins: it is the one in the player bar.
            (Some(g), Some(t)) if t.y > g.y => return Ok(Outcome::Already),
            (Some(g), _) => break g,
            (None, Some(_)) => return Ok(Outcome::Already),
            (None, None) => {}
        }
        if pc.now().duration_since(start) >= patience {
            return Err(Failure::NotFound);
        }
        pc.sleep(POLL);
    };
    press(pc, &hwnd, &button)?;

    let pressed = pc.now();
    loop {
        let there = player_button(pc, &hwnd, reached)?;
        let still = player_button(pc, &hwnd, wanted)?;
        if let Some(t) = there {
            if still.is_none_or(|s| t.y > s.y) {
                return Ok(Outcome::Done);
            }
        }
        if pc.now().duration_since(pressed) >= VERIFY {
            return Err(Failure::NotVerified);
        }
        pc.sleep(POLL);
    }
}

/// winapp from its WinGet locations first, then PATH (absolute entries only,
/// never the current directory).
fn find_winapp() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let known = local.iter().flat_map(|l| {
        [
            l.join(r"Microsoft\WindowsApps"),
            l.join(r"Microsoft\WinGet\Links"),
        ]
    });
    let path = std::env::var_os("PATH").unwrap_or_default();
    known
        .chain(std::env::split_paths(&path))
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("winapp.exe"))
        // App execution aliases are reparse points that `is_file` rejects.
        .find(|exe| exe.symlink_metadata().is_ok_and(|m| !m.is_dir()))
}

/// The real machine.
pub struct Machine;

impl Pc for Machine {
    #[cfg(windows)]
    fn confirm(&self, text: &str, german: bool) -> bool {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            IDYES, MB_DEFBUTTON2, MB_ICONQUESTION, MB_SETFOREGROUND, MB_TOPMOST, MB_YESNO,
            MessageBoxW,
        };
        let title = if german {
            "Dein Pet fragt"
        } else {
            "Your pet asks"
        };
        let (text, title) = (wide(text), wide(title));
        // "No" is the default button: the Enter that sent the sentence, held a
        // moment too long, must not approve the action.
        let answer = unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                title.as_ptr(),
                MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2 | MB_TOPMOST | MB_SETFOREGROUND,
            )
        };
        answer == IDYES
    }

    #[cfg(not(windows))]
    fn confirm(&self, _text: &str, _german: bool) -> bool {
        false
    }

    #[cfg(windows)]
    fn open(&self, app: App) -> Result<(), Failure> {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let (verb, target) = (wide("open"), wide(&app.target()));
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        // Documented contract: values above 32 mean success.
        if result as isize > 32 {
            Ok(())
        } else {
            Err(Failure::AppNotInstalled)
        }
    }

    #[cfg(not(windows))]
    fn open(&self, _app: App) -> Result<(), Failure> {
        Err(Failure::Unsupported)
    }

    fn winapp(&self, args: &[&str]) -> Result<Option<Value>, Failure> {
        let exe = find_winapp().ok_or(Failure::WinappMissing)?;
        let mut cmd = std::process::Command::new(exe);
        cmd.arg("ui")
            .args(args)
            .arg("--json")
            // What the pet does on this PC is nobody else's business.
            .env("WINAPP_CLI_TELEMETRY_OPTOUT", "1");
        run_json(cmd, CALL_TIMEOUT)
    }

    fn now(&self) -> Instant {
        Instant::now()
    }

    fn sleep(&self, d: Duration) {
        std::thread::sleep(d)
    }
}

/// Runs a program without a shell or console window and parses its stdout.
fn run_json(mut cmd: std::process::Command, timeout: Duration) -> Result<Option<Value>, Failure> {
    use std::io::Read;
    use std::process::Stdio;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| Failure::Failed)?;
    let mut stdout = child.stdout.take().ok_or(Failure::Failed)?;
    // Read in parallel, or a full pipe would block the child until the timeout.
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out);
        out
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Failure::Failed);
            }
        }
    };
    let out = reader.join().map_err(|_| Failure::Failed)?;
    Ok(if status.success() {
        serde_json::from_slice(&out).ok()
    } else {
        None
    })
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::{Cell, RefCell};

    /// A Spotify-like window: `playing` flips when the player button is pressed.
    struct Fake {
        yes: bool,
        answer_after: Duration,
        process: &'static str,
        /// Status polls until the window exists.
        starts_after: Cell<u32>,
        playing: Cell<bool>,
        stuck: bool,
        buttons: Vec<Value>,
        clock: Cell<Instant>,
        asked: RefCell<Vec<String>>,
        opened: RefCell<Vec<App>>,
        pressed: RefCell<Vec<String>>,
    }

    impl Fake {
        fn new() -> Self {
            Fake {
                yes: true,
                answer_after: Duration::from_secs(2),
                process: "Spotify",
                starts_after: Cell::new(0),
                playing: Cell::new(false),
                stuck: false,
                buttons: vec![],
                clock: Cell::new(Instant::now()),
                asked: RefCell::default(),
                opened: RefCell::default(),
                pressed: RefCell::default(),
            }
        }
        fn untouched(&self) -> bool {
            self.opened.borrow().is_empty() && self.pressed.borrow().is_empty()
        }
    }

    fn button(selector: &str, name: &str, y: i32) -> Value {
        json!({"selector": selector, "name": name, "type": "Button", "isEnabled": true,
               "isOffscreen": false, "isInvokable": true, "x": 1, "y": y, "width": 9, "height": 9})
    }

    impl Pc for Fake {
        fn confirm(&self, text: &str, _german: bool) -> bool {
            self.asked.borrow_mut().push(text.into());
            self.sleep(self.answer_after);
            self.yes
        }
        fn open(&self, app: App) -> Result<(), Failure> {
            self.opened.borrow_mut().push(app);
            Ok(())
        }
        fn winapp(&self, args: &[&str]) -> Result<Option<Value>, Failure> {
            match args[0] {
                "status" => {
                    let left = self.starts_after.get();
                    self.starts_after.set(left.saturating_sub(1));
                    let hwnd = if left == 0 { 42 } else { 0 };
                    Ok(Some(json!({"processName": self.process, "hwnd": hwnd})))
                }
                "search" => {
                    assert_eq!(&args[2..4], ["-w", "42"], "must stay in the checked window");
                    let mut all = self.buttons.clone();
                    let name = if self.playing.get() { "Pause" } else { "Play" };
                    all.push(button("btn-player", name, 900));
                    // Substring matches, like winapp.
                    let q = args[1].to_lowercase();
                    all.retain(|b| b["name"].as_str().unwrap().to_lowercase().contains(&q));
                    Ok(Some(json!({"matchCount": all.len(), "matches": all})))
                }
                "invoke" => {
                    self.pressed.borrow_mut().push(args[1].into());
                    if args[1] == "btn-player" && !self.stuck {
                        self.playing.set(!self.playing.get());
                    }
                    Ok(Some(json!({"elementId": args[1]})))
                }
                other => panic!("unexpected winapp command {other}"),
            }
        }
        fn now(&self) -> Instant {
            self.clock.get()
        }
        fn sleep(&self, d: Duration) {
            self.clock.set(self.clock.get() + d);
        }
    }

    fn click_action(label: &str) -> Action {
        Action::Click {
            app: App::Spotify,
            label: label.into(),
        }
    }

    #[test]
    fn nothing_happens_without_a_yes() {
        for action in [
            Action::Open { app: App::Spotify },
            Action::Play,
            Action::Pause,
            click_action("Play"),
        ] {
            let pc = Fake {
                yes: false,
                ..Fake::new()
            };
            assert_eq!(confirm_and_run(&pc, &action, true), Err(Failure::Denied));
            assert_eq!(pc.asked.borrow().len(), 1);
            assert!(pc.untouched());
        }
    }

    #[test]
    fn a_late_yes_is_expired() {
        let pc = Fake {
            answer_after: Duration::from_secs(61),
            ..Fake::new()
        };
        assert_eq!(
            confirm_and_run(&pc, &Action::Open { app: App::Spotify }, true),
            Err(Failure::Expired)
        );
        assert!(pc.untouched());
    }

    #[test]
    fn opens_spotify_then_waits_for_it_and_plays() {
        let pc = Fake {
            starts_after: Cell::new(8),
            ..Fake::new()
        };
        let open = Action::Open { app: App::Spotify };
        assert_eq!(confirm_and_run(&pc, &open, true), Ok(Outcome::Opened));
        assert_eq!(confirm_and_run(&pc, &Action::Play, true), Ok(Outcome::Done));
        assert_eq!(*pc.opened.borrow(), [App::Spotify]);
        assert_eq!(*pc.pressed.borrow(), ["btn-player"]);
        assert_eq!(
            *pc.asked.borrow(),
            [
                "Darf dein Pet Spotify öffnen?",
                "Darf dein Pet in Spotify die Musik starten?"
            ]
        );
    }

    #[test]
    fn a_click_right_after_opening_waits_for_the_app() {
        let pc = Fake {
            starts_after: Cell::new(8),
            ..Fake::new()
        };
        assert_eq!(
            confirm_and_run(&pc, &click_action("Play"), true),
            Ok(Outcome::Clicked)
        );
        assert_eq!(*pc.pressed.borrow(), ["btn-player"]);
    }

    #[test]
    fn playing_music_is_left_alone() {
        let pc = Fake {
            playing: Cell::new(true),
            // A playlist page keeps its own "Play" button above the player bar.
            buttons: vec![button("btn-list", "Play", 300)],
            ..Fake::new()
        };
        assert_eq!(
            confirm_and_run(&pc, &Action::Play, false),
            Ok(Outcome::Already)
        );
        assert!(pc.pressed.borrow().is_empty());
        assert_eq!(
            confirm_and_run(&pc, &Action::Pause, false),
            Ok(Outcome::Done)
        );
        assert_eq!(*pc.pressed.borrow(), ["btn-player"]);
    }

    #[test]
    fn success_is_only_reported_when_the_player_shows_it() {
        let pc = Fake {
            stuck: true,
            ..Fake::new()
        };
        assert_eq!(
            confirm_and_run(&pc, &Action::Play, true),
            Err(Failure::NotVerified)
        );
        assert_eq!(pc.pressed.borrow().len(), 1);
    }

    #[test]
    fn a_foreign_window_with_the_same_title_is_never_touched() {
        let pc = Fake {
            process: "msedge",
            ..Fake::new()
        };
        for action in [Action::Play, click_action("Play")] {
            assert_eq!(
                confirm_and_run(&pc, &action, true),
                Err(Failure::AppNotOpen)
            );
        }
        assert!(pc.untouched());
    }

    #[test]
    fn click_needs_exactly_one_exact_match() {
        let mut dead = button("btn-dead", "Suche", 10);
        dead["isEnabled"] = json!(false);
        let mut text = button("lbl-home", "Home", 10);
        text["isInvokable"] = json!(false);
        text["invokableAncestor"] = button("btn-home", "Home", 10);
        let pc = Fake {
            buttons: vec![
                button("a", "Mix", 1),
                button("b", "Mix", 2),
                button("c", "Playlist", 3),
                dead,
                text,
            ],
            ..Fake::new()
        };
        let run = |label: &str| confirm_and_run(&pc, &click_action(label), true);
        assert_eq!(run("Mix"), Err(Failure::Ambiguous));
        assert_eq!(run("List"), Err(Failure::NotFound));
        assert_eq!(run("Suche"), Err(Failure::NotFound));
        assert!(pc.pressed.borrow().is_empty());
        assert_eq!(run("playlist"), Ok(Outcome::Clicked));
        assert_eq!(run("Home"), Ok(Outcome::Clicked));
        assert_eq!(*pc.pressed.borrow(), ["c", "btn-home"]);
    }

    #[test]
    fn unsafe_labels_are_rejected_before_asking() {
        let pc = Fake::new();
        for label in [
            "",
            " a",
            "--on",
            "@file",
            "a\nb",
            "a\"b",
            "a\u{202e}b",
            &"x".repeat(61),
        ] {
            assert_eq!(
                confirm_and_run(&pc, &click_action(label), true),
                Err(Failure::Invalid),
                "{label:?}"
            );
        }
        assert!(pc.asked.borrow().is_empty());
    }

    #[test]
    fn only_known_actions_and_apps_deserialize() {
        let ok = |v: Value| serde_json::from_value::<Action>(v);
        assert_eq!(
            ok(json!({"type": "open", "app": "spotify"})).unwrap(),
            Action::Open { app: App::Spotify }
        );
        assert_eq!(ok(json!({"type": "play"})).unwrap(), Action::Play);
        assert!(ok(json!({"type": "open", "app": "cmd"})).is_err());
        assert!(ok(json!({"type": "shell", "command": "dir"})).is_err());
        assert!(ok(json!({"type": "click", "app": "notepad", "label": "x", "at": "1,2"})).is_err());
    }

    /// Real winapp against real Notepad; only the dialog is answered by the test.
    /// CI: `cargo test -- --ignored live_`, see docs/TESTING.md.
    #[cfg(windows)]
    #[test]
    #[ignore = "needs winapp and an interactive Windows desktop"]
    fn live_winapp_presses_a_button_in_notepad() {
        struct Live;
        impl Pc for Live {
            fn confirm(&self, _: &str, _: bool) -> bool {
                true
            }
            fn open(&self, app: App) -> Result<(), Failure> {
                Machine.open(app)
            }
            fn winapp(&self, args: &[&str]) -> Result<Option<Value>, Failure> {
                let out = Machine.winapp(args);
                println!("winapp ui {args:?} -> {out:?}");
                out
            }
            fn now(&self) -> Instant {
                Instant::now()
            }
            fn sleep(&self, d: Duration) {
                std::thread::sleep(d)
            }
        }
        assert!(status().winapp, "winapp not found");
        let open = Action::Open { app: App::Notepad };
        assert_eq!(confirm_and_run(&Live, &open, false), Ok(Outcome::Opened));
        let hwnd = wait_for_window(&Live, App::Notepad, APP_START).expect("notepad window");
        let press = |label: &str| {
            let action = Action::Click {
                app: App::Notepad,
                label: label.into(),
            };
            confirm_and_run(&Live, &action, false)
        };
        assert_eq!(press("No such button"), Err(Failure::NotFound));
        assert_eq!(press("Maximize"), Ok(Outcome::Clicked));
        std::thread::sleep(Duration::from_secs(1));
        // The button's name changes only if the click really arrived.
        assert_eq!(controls(&Live, &hwnd, "Restore", true).unwrap().len(), 1);
        assert_eq!(press("Close"), Ok(Outcome::Clicked));
    }
}
