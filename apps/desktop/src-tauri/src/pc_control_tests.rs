use super::*;
use serde_json::json;
use std::cell::{Cell, RefCell};

/// A PC with one window. Its player flips when the player button is pressed,
/// its fields remember what was written.
pub(crate) struct Fake {
    pub yes: bool,
    pub trust: Trust,
    answer_after: Duration,
    windows: RefCell<Vec<Window>>,
    /// `windows()` calls until the windows exist.
    starts_after: Cell<u32>,
    playing: Cell<bool>,
    stuck: bool,
    controls: Vec<Value>,
    password: Cell<bool>,
    field_text: RefCell<String>,
    /// Happens while the question is open.
    meanwhile: Option<fn(&Fake)>,
    clock: Cell<Instant>,
    pub asked: RefCell<Vec<String>>,
    launched: RefCell<Vec<String>>,
    pressed: RefCell<Vec<String>>,
    pictures: PathBuf,
    frame: Cell<Frame>,
    /// Pixel size of the screenshots.
    picture: (u32, u32),
    pub dragged: RefCell<Vec<Vec<(i32, i32)>>>,
    pub stopped: Cell<bool>,
}

const FRAME: Frame = Frame {
    x: -200,
    y: 100,
    width: 2000,
    height: 1000,
};

pub(crate) fn window(process: &str, title: &str) -> Window {
    Window {
        hwnd: 42,
        title: title.into(),
        process: process.into(),
    }
}

fn control(kind: &str, selector: &str, name: &str, y: i32) -> Value {
    json!({"selector": selector, "name": name, "type": kind, "isEnabled": true,
           "isOffscreen": false, "isInvokable": kind == "Button", "y": y,
           "isEditable": kind == "Edit"})
}

fn button(selector: &str, name: &str, y: i32) -> Value {
    control("Button", selector, name, y)
}

impl Fake {
    pub fn trusting(mut self, trust: Trust) -> Self {
        self.trust = trust;
        self
    }

    pub fn with(windows: Vec<Window>) -> Self {
        Fake {
            yes: true,
            trust: Trust::Always,
            answer_after: Duration::from_secs(2),
            windows: RefCell::new(windows),
            starts_after: Cell::new(0),
            playing: Cell::new(false),
            stuck: false,
            controls: vec![],
            password: Cell::new(false),
            field_text: RefCell::default(),
            meanwhile: None,
            clock: Cell::new(Instant::now()),
            asked: RefCell::default(),
            launched: RefCell::default(),
            pressed: RefCell::default(),
            pictures: std::env::temp_dir(),
            frame: Cell::new(FRAME),
            picture: (2000, 1000),
            dragged: RefCell::default(),
            stopped: Cell::new(false),
        }
    }
    fn spotify() -> Self {
        Fake::with(vec![window("spotify", "Spotify Premium")])
    }
    fn editor() -> Self {
        Fake {
            controls: vec![control("Edit", "txt", "Text", 1)],
            ..Fake::with(vec![window("notepad", "Notiz - Editor")])
        }
    }
    fn untouched(&self) -> bool {
        self.launched.borrow().is_empty()
            && self.pressed.borrow().is_empty()
            && self.field_text.borrow().is_empty()
    }
    fn go(&self, action: &Action) -> Result<Outcome, Failure> {
        perform(self, &mut None, action, true).map(|r| r.outcome)
    }
}

impl Pc for Fake {
    fn asks(&self, critical: bool) -> bool {
        self.trust.asks(critical)
    }
    fn confirm(&self, text: &str, _german: bool) -> bool {
        self.asked.borrow_mut().push(text.into());
        self.sleep(self.answer_after);
        if let Some(f) = self.meanwhile {
            f(self);
        }
        self.yes
    }
    fn start_apps(&self) -> Result<Vec<StartApp>, Failure> {
        Ok(start_menu())
    }
    fn launch(&self, app: &StartApp) -> Result<(), Failure> {
        self.launched.borrow_mut().push(app.id.clone());
        Ok(())
    }
    fn windows(&self) -> Vec<Window> {
        let left = self.starts_after.get();
        self.starts_after.set(left.saturating_sub(1));
        if left > 0 {
            return vec![];
        }
        self.windows.borrow().clone()
    }
    fn winapp(
        &self,
        verb: &str,
        options: &[&str],
        values: &[&str],
    ) -> Result<Option<Value>, Failure> {
        assert_eq!(
            &options[..2],
            ["-w", "42"],
            "must stay in the checked window"
        );
        Ok(match verb {
            "search" => {
                let mut all = self.controls.clone();
                let name = if self.playing.get() { "Pause" } else { "Play" };
                all.push(button("btn-player", name, 900));
                if let Some(i) = options.iter().position(|o| *o == "--type") {
                    all.retain(|c| c["type"] == options[i + 1]);
                }
                // Substring matches, like winapp.
                let q = values.first().unwrap_or(&"").to_lowercase();
                all.retain(|c| c["name"].as_str().unwrap().to_lowercase().contains(&q));
                Some(json!({"matchCount": all.len(), "matches": all}))
            }
            "invoke" => {
                self.pressed.borrow_mut().push(values[0].into());
                if values[0] == "btn-player" && !self.stuck {
                    self.playing.set(!self.playing.get());
                }
                Some(json!({"elementId": values[0]}))
            }
            "get-property" => {
                let p = if self.password.get() { "True" } else { "False" };
                Some(json!({"properties": {"IsPassword": p}}))
            }
            "get-value" => Some(json!({"text": *self.field_text.borrow()})),
            "set-value" => {
                if !self.stuck {
                    *self.field_text.borrow_mut() = values[1].into();
                }
                Some(json!({"elementId": values[0]}))
            }
            "screenshot" => {
                let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
                png.extend(self.picture.0.to_be_bytes());
                png.extend(self.picture.1.to_be_bytes());
                std::fs::write(options[3], png).unwrap();
                Some(json!({"filePath": options[3]}))
            }
            "inspect" => Some(json!({"windows": [{"hwnd": 42, "title": "T", "elements": [
                {"type": "Pane", "name": "", "children": [
                    {"type": "Button", "name": "Pinsel"},
                    {"type": "Button", "name": "Pinsel"},
                ]},
            ]}]})),
            other => panic!("unexpected winapp command {other}"),
        })
    }
    fn picture_path(&self) -> Result<PathBuf, Failure> {
        Ok(self
            .pictures
            .join(format!("pet-test-{}.png", std::process::id())))
    }
    fn passing_picture_path(&self) -> Result<PathBuf, Failure> {
        let name = format!("{:?}", std::thread::current().id());
        let name = name.replace(|c: char| !c.is_alphanumeric(), "");
        Ok(self
            .pictures
            .join(format!("pet-pass-{}-{name}.png", std::process::id())))
    }
    fn frame(&self, _window: &Window) -> Option<Frame> {
        Some(self.frame.get())
    }
    fn drag(&self, _window: &Window, points: &[(i32, i32)]) -> Result<(), Failure> {
        self.dragged.borrow_mut().push(points.to_vec());
        Ok(())
    }
    fn stopped(&self) -> bool {
        self.stopped.get()
    }
    fn now(&self) -> Instant {
        self.clock.get()
    }
    fn sleep(&self, d: Duration) {
        self.clock.set(self.clock.get() + d);
    }
}

fn start_menu() -> Vec<StartApp> {
    [
        "Spotify",
        "Uninstall Spotify",
        "Editor",
        "Google Chrome",
        "Visual Studio Code",
        "Word",
        "Unity 6000.1",
        "Unity 6000.7",
        "Uninstall Foo",
    ]
    .map(|n| StartApp {
        name: n.into(),
        id: format!("id:{n}"),
    })
    .to_vec()
}

fn open(app: &str) -> Action {
    Action::Open { app: app.into() }
}
fn press_in(app: &str, label: &str) -> Action {
    Action::Click {
        app: app.into(),
        label: label.into(),
    }
}
fn write(app: &str, text: &str, field: Option<&str>) -> Action {
    Action::Type {
        app: app.into(),
        text: text.into(),
        field: field.map(Into::into),
    }
}
fn photo(app: &str) -> Action {
    Action::Screenshot { app: app.into() }
}

#[test]
fn nothing_happens_without_a_yes() {
    for action in [
        open("spotify"),
        Action::Play,
        press_in("spotify", "Play"),
        write("spotify", "hi", None),
        photo("spotify"),
    ] {
        let pc = Fake {
            yes: false,
            controls: vec![control("Edit", "txt", "Suche", 1)],
            pictures: PathBuf::from("/nonexistent"),
            ..Fake::spotify()
        };
        assert_eq!(pc.go(&action), Err(Failure::Denied), "{action:?}");
        assert_eq!(pc.asked.borrow().len(), 1);
        assert!(pc.untouched());
    }
}

#[test]
fn a_late_yes_is_expired() {
    let pc = Fake {
        answer_after: Duration::from_secs(61),
        ..Fake::spotify()
    };
    assert_eq!(pc.go(&open("spotify")), Err(Failure::Expired));
    assert_eq!(pc.go(&press_in("spotify", "Play")), Err(Failure::Expired));
    assert!(pc.untouched());
}

#[test]
fn opens_any_start_menu_app_by_name() {
    let id = |name: &str| find_app(&start_menu(), name).map(|a| a.id);
    assert_eq!(id("spotify").unwrap(), "id:Spotify");
    assert_eq!(id("chrome").unwrap(), "id:Google Chrome");
    assert_eq!(id("vs code").unwrap(), "id:Visual Studio Code");
    assert_eq!(id("notepad").unwrap(), "id:Editor");
    assert_eq!(id("Unity"), Err(Failure::AppAmbiguous));
    assert_eq!(id("unity 6000.7").unwrap(), "id:Unity 6000.7");
    assert_eq!(id("wor"), Err(Failure::AppNotInstalled));
    // Uninstallers never answer to the name of the app.
    assert_eq!(id("foo"), Err(Failure::AppNotInstalled));

    // The name as asked beats another name for it; equal names stay ambiguous.
    let entry = |name: &str, id: &str| StartApp {
        name: name.into(),
        id: id.into(),
    };
    let mut apps = vec![entry("Editor", "1"), entry("Notepad", "2")];
    assert_eq!(find_app(&apps, "Notepad").unwrap().id, "2");
    apps.push(entry("notepad", "3"));
    assert_eq!(find_app(&apps, "Notepad"), Err(Failure::AppAmbiguous));

    let pc = Fake::with(vec![]);
    assert_eq!(pc.go(&open("chrome")), Ok(Outcome::Opened));
    assert_eq!(
        *pc.asked.borrow(),
        ["Darf dein Pet „Google Chrome“ öffnen?"]
    );
    assert_eq!(*pc.launched.borrow(), ["id:Google Chrome"]);
}

#[test]
fn finds_windows_by_program_or_title_ending() {
    let windows = vec![
        window("msedge", "Spotify – Web Player - Microsoft Edge"),
        window("code", "main.rs - pet-os - Visual Studio Code"),
        window("applicationframehost", "Rechner"),
        window("discord", "#general | Server - Discord"),
        window("discord", "Friends - Discord"),
    ];
    let title = |name: &str| find_window(&windows, name).map(|w| w.map(|w| w.title));
    // A web page cannot pose as the app.
    assert_eq!(title("spotify"), Ok(None));
    assert_eq!(title("edge").unwrap().unwrap(), windows[0].title);
    assert_eq!(title("vs code").unwrap().unwrap(), windows[1].title);
    assert_eq!(title("calculator").unwrap().unwrap(), "Rechner");
    assert_eq!(title("discord").unwrap().unwrap(), windows[3].title);

    let twins = [window("a", "X - Tool"), window("b", "Y - Tool")];
    assert_eq!(find_window(&twins, "tool"), Err(Failure::AppAmbiguous));
}

#[test]
fn steps_after_an_open_step_wait_for_the_app() {
    let pc = Fake {
        starts_after: Cell::new(8),
        ..Fake::spotify()
    };
    let mut opened = None;
    let mut go = |a: &Action| perform(&pc, &mut opened, a, true).map(|r| r.outcome);
    assert_eq!(go(&open("spotify")), Ok(Outcome::Opened));
    assert_eq!(go(&Action::Play), Ok(Outcome::Done));
    assert_eq!(*pc.pressed.borrow(), ["btn-player"]);

    // Without one, a missing window is reported at once.
    let pc = Fake::with(vec![]);
    let start = pc.now();
    assert_eq!(pc.go(&Action::Play), Err(Failure::AppNotOpen));
    assert_eq!(pc.now(), start);
}

#[test]
fn the_question_names_the_window() {
    let pc = Fake::with(vec![window("spotify", "Lied\u{202e}\n - Spotify")]);
    assert_eq!(pc.go(&press_in("spotify", "Play")), Ok(Outcome::Clicked));
    assert_eq!(
        *pc.asked.borrow(),
        ["Darf dein Pet auf „Play“ klicken?\n\nFenster: Lied - Spotify\nProgramm: spotify.exe"]
    );
}

#[test]
fn a_window_replaced_during_the_question_is_not_used() {
    let pc = Fake {
        meanwhile: Some(|pc| pc.windows.borrow_mut()[0].process = "bank".into()),
        ..Fake::spotify()
    };
    assert_eq!(pc.go(&press_in("spotify", "Play")), Err(Failure::Changed));
    assert!(pc.untouched());
}

#[test]
fn a_new_page_during_the_question_is_not_used() {
    let turn_page =
        Some((|pc| pc.windows.borrow_mut()[0].title = "Bank - Editor".into()) as fn(&Fake));
    for action in [
        press_in("editor", "Play"),
        write("editor", "Hallo", None),
        photo("editor"),
    ] {
        let pc = Fake {
            meanwhile: turn_page,
            ..Fake::editor()
        };
        assert_eq!(pc.go(&action), Err(Failure::Changed));
        assert!(pc.untouched());
    }
    // A player shows the next song in its title; that is no reason to stop.
    let pc = Fake {
        meanwhile: turn_page,
        ..Fake::spotify()
    };
    assert_eq!(pc.go(&Action::Play), Ok(Outcome::Done));
}

#[test]
fn asks_as_often_as_the_level_says() {
    let run = |trust, pc: Fake, action: Action| {
        let pc = Fake { trust, ..pc };
        assert!(pc.go(&action).is_ok(), "{action:?}");
        pc.asked.borrow().len()
    };
    let buttons = || Fake {
        controls: vec![button("a", "Neu", 1), button("b", "Alles löschen", 2)],
        ..Fake::with(vec![window("notepad", "Notiz - Editor")])
    };
    let filled = || {
        let pc = Fake::editor();
        *pc.field_text.borrow_mut() = "alt".into();
        pc
    };
    let bank = || Fake::with(vec![window("chrome", "Volksbank - Chrome")]);
    type Step = (fn() -> Fake, Action, usize);
    let steps: [Step; 9] = [
        (Fake::spotify, open("spotify"), 0),
        (Fake::spotify, open("uninstall spotify"), 1),
        (Fake::spotify, Action::Play, 0),
        (buttons, press_in("editor", "Neu"), 0),
        (buttons, press_in("editor", "Alles löschen"), 1),
        (Fake::editor, write("editor", "Hallo", None), 0),
        (filled, write("editor", "Hallo", None), 1),
        (Fake::editor, photo("editor"), 0),
        (bank, press_in("chrome", "Play"), 1),
    ];
    for (pc, action, critical) in steps {
        assert_eq!(run(Trust::Always, pc(), action.clone()), 1);
        assert_eq!(
            run(Trust::Critical, pc(), action.clone()),
            critical,
            "{action:?}"
        );
        assert_eq!(run(Trust::Full, pc(), action), 0);
    }
}

#[test]
fn full_trust_keeps_the_limits() {
    let full = |pc: Fake| Fake {
        trust: Trust::Full,
        ..pc
    };
    let shell = full(Fake::with(vec![window("powershell", "PowerShell")]));
    assert_eq!(
        shell.go(&press_in("powershell", "Play")),
        Err(Failure::AppBlocked)
    );
    let secret = full(Fake::editor());
    secret.password.set(true);
    assert_eq!(
        secret.go(&write("editor", "x", None)),
        Err(Failure::Password)
    );
    let stopped = full(Fake::spotify());
    stopped.stopped.set(true);
    assert_eq!(stopped.go(&open("spotify")), Err(Failure::Interrupted));
    assert!(shell.untouched() && secret.untouched() && stopped.untouched());
}

#[test]
fn playing_music_is_left_alone() {
    let pc = Fake {
        playing: Cell::new(true),
        // A playlist page keeps its own "Play" button above the player bar.
        controls: vec![button("btn-list", "Play", 300)],
        ..Fake::spotify()
    };
    assert_eq!(pc.go(&Action::Play), Ok(Outcome::Already));
    assert!(pc.pressed.borrow().is_empty() && pc.asked.borrow().is_empty());
    assert_eq!(pc.go(&Action::Pause), Ok(Outcome::Done));
    assert_eq!(*pc.pressed.borrow(), ["btn-player"]);
}

#[test]
fn success_is_only_reported_when_the_app_shows_it() {
    let pc = Fake {
        stuck: true,
        ..Fake::spotify()
    };
    assert_eq!(pc.go(&Action::Play), Err(Failure::NotVerified));
    let pc = Fake {
        stuck: true,
        ..Fake::editor()
    };
    assert_eq!(
        pc.go(&write("editor", "hi", None)),
        Err(Failure::NotVerified)
    );
}

#[test]
fn never_operates_command_lines_or_itself() {
    for w in [
        window("windowsterminal", "Tool"),
        window("cmd", "Tool"),
        window("pet-agent-desktop", "Tool"),
        window("explorer", "Ausführen"),
        window("", "Tool"),
    ] {
        let name = w.title.clone();
        let pc = Fake {
            controls: vec![control("Edit", "txt", "Text", 1)],
            ..Fake::with(vec![w])
        };
        assert_eq!(pc.go(&write(&name, "dir", None)), Err(Failure::AppBlocked));
        assert_eq!(pc.go(&press_in(&name, "Play")), Err(Failure::AppBlocked));
        assert!(pc.asked.borrow().is_empty() && pc.untouched());
    }
}

#[test]
fn click_needs_exactly_one_exact_match() {
    let mut dead = button("btn-dead", "Suche", 10);
    dead["isEnabled"] = json!(false);
    let mut text = control("Text", "lbl-home", "Home", 10);
    text["invokableAncestor"] = button("btn-home", "Home", 10);
    let pc = Fake {
        controls: vec![
            button("a", "Mix", 1),
            button("b", "Mix", 2),
            button("c", "Playlist", 3),
            dead,
            text,
        ],
        ..Fake::spotify()
    };
    let run = |label: &str| pc.go(&press_in("spotify", label));
    assert_eq!(run("Mix"), Err(Failure::Ambiguous));
    assert_eq!(run("List"), Err(Failure::NotFound));
    assert_eq!(run("Suche"), Err(Failure::NotFound));
    assert!(pc.asked.borrow().is_empty());
    assert_eq!(run("playlist"), Ok(Outcome::Clicked));
    assert_eq!(run("Home"), Ok(Outcome::Clicked));
    assert_eq!(*pc.pressed.borrow(), ["c", "btn-home"]);
}

#[test]
fn writes_into_the_only_field_and_warns_before_replacing() {
    let pc = Fake::editor();
    assert_eq!(pc.go(&write("editor", "--x @y", None)), Ok(Outcome::Done));
    assert_eq!(*pc.field_text.borrow(), "--x @y");
    assert_eq!(pc.go(&write("editor", "neu", None)), Ok(Outcome::Done));
    let asked = pc.asked.borrow();
    assert!(asked[0].contains("--x @y") && !asked[0].contains("ACHTUNG"));
    assert!(asked[1].contains("neu") && asked[1].contains("ersetzt"));
}

#[test]
fn several_fields_need_a_name() {
    let pc = Fake {
        controls: vec![
            control("Edit", "a", "Name", 1),
            control("Edit", "b", "Ort", 2),
            control("Document", "page", "Seite", 3),
        ],
        ..Fake::with(vec![window("app", "App")])
    };
    assert_eq!(
        pc.go(&write("app", "x", None)),
        Err(Failure::FieldAmbiguous)
    );
    assert_eq!(
        pc.go(&write("app", "x", Some("Land"))),
        Err(Failure::NoField)
    );
    assert_eq!(pc.go(&write("app", "x", Some("ort"))), Ok(Outcome::Done));
}

#[test]
fn never_types_passwords_or_over_new_text() {
    let pc = Fake {
        password: Cell::new(true),
        ..Fake::editor()
    };
    assert_eq!(pc.go(&write("editor", "x", None)), Err(Failure::Password));
    assert!(pc.asked.borrow().is_empty() && pc.untouched());

    let pc = Fake {
        meanwhile: Some(|pc| *pc.field_text.borrow_mut() = "von Hand".into()),
        ..Fake::editor()
    };
    assert_eq!(pc.go(&write("editor", "x", None)), Err(Failure::Changed));
    assert_eq!(*pc.field_text.borrow(), "von Hand");
}

#[test]
fn a_control_that_changed_during_the_question_is_not_used() {
    // The one button of a player is "Play" or "Pause".
    let pc = Fake {
        meanwhile: Some(|pc| pc.playing.set(true)),
        ..Fake::spotify()
    };
    assert_eq!(pc.go(&press_in("spotify", "Play")), Err(Failure::Changed));
    assert!(pc.untouched());

    let pc = Fake {
        meanwhile: Some(|pc| pc.password.set(true)),
        ..Fake::editor()
    };
    assert_eq!(pc.go(&write("editor", "x", None)), Err(Failure::Password));
    assert!(pc.untouched());
}

#[test]
fn a_screenshot_is_saved_and_shown() {
    let pc = Fake::spotify();
    let report = perform(&pc, &mut None, &photo("spotify"), true).unwrap();
    assert_eq!(report.outcome, Outcome::Saved);
    let path = report.path.unwrap();
    assert!(Path::new(&path).is_file());
    assert!(
        report
            .preview
            .unwrap()
            .starts_with("data:image/png;base64,iVBO")
    );
    std::fs::remove_file(path).unwrap();
}

#[test]
fn unsafe_names_and_texts_are_rejected_before_asking() {
    let pc = Fake::editor();
    for bad in ["", " a", "a\nb", "a\u{202e}b", &"x".repeat(61)] {
        for action in [
            open(bad),
            press_in("editor", bad),
            write("editor", "x", Some(bad)),
        ] {
            assert_eq!(pc.go(&action), Err(Failure::Invalid), "{action:?}");
        }
    }
    for bad in ["  ", "a\u{1b}[b", &"x".repeat(301)] {
        assert_eq!(pc.go(&write("editor", bad, None)), Err(Failure::Invalid));
    }
    assert!(pc.asked.borrow().is_empty());
}

#[test]
fn only_known_actions_deserialize() {
    let parse = serde_json::from_value::<Action>;
    assert_eq!(
        parse(json!({"type": "type", "app": "editor", "text": "x"})).unwrap(),
        write("editor", "x", None)
    );
    assert_eq!(parse(json!({"type": "play"})).unwrap(), Action::Play);
    assert!(parse(json!({"type": "shell", "command": "dir"})).is_err());
    assert!(parse(json!({"type": "click", "app": "a", "label": "x", "at": "1,2"})).is_err());
}

/// Real winapp against real Notepad; only the dialog is answered by the test.
/// CI: `cargo test -- --ignored live_`.
const LINE: &[(f64, f64)] = &[(0.0, 0.0), (1000.0, 500.0)];

fn paint() -> Fake {
    Fake::with(vec![window("mspaint", "Unbenannt - Paint")])
}

#[test]
fn stop_ends_every_kind_of_step() {
    let steps = [
        open("Spotify"),
        Action::Play,
        press_in("notepad", "Datei"),
        write("notepad", "Hallo", None),
        photo("notepad"),
    ];
    for step in &steps {
        let pc = || Fake {
            controls: vec![
                control("Edit", "txt", "Text", 1),
                button("btn-file", "Datei", 1),
            ],
            ..Fake::with(vec![
                window("notepad", "Notiz - Editor"),
                window("spotify", "Spotify Premium"),
            ])
        };
        // Before the question: it is not asked any more.
        let early = pc();
        early.stopped.set(true);
        assert_eq!(early.go(step), Err(Failure::Interrupted), "{step:?}");
        assert!(early.asked.borrow().is_empty());
        // While it is open: the late yes does nothing.
        let late = Fake {
            meanwhile: Some(|pc| pc.stopped.set(true)),
            ..pc()
        };
        assert_eq!(late.go(step), Err(Failure::Interrupted), "{step:?}");
        assert_eq!(late.asked.borrow().len(), 1);
        assert!(early.untouched() && late.untouched());
    }
}

#[test]
fn chatgpt_sees_a_window_only_after_a_yes_that_names_openai() {
    let pc = Fake {
        yes: false,
        ..paint()
    };
    assert_eq!(look(&pc, None, "Paint", true).err(), Some(Failure::Denied));
    assert!(pc.asked.borrow()[0].contains("OpenAI"));
    assert!(pc.asked.borrow()[0].contains("mspaint.exe"));

    let pc = paint();
    let seen = look(&pc, None, "Paint", true).unwrap();
    assert!(seen.image.starts_with("data:image/png;base64,"));
    assert_eq!(seen.controls, ["Button: Pinsel"]);
    assert_eq!(seen.seen.unwrap().high(), 500.0);
    assert!(!pc.passing_picture_path().unwrap().exists(), "deleted");
}

#[test]
fn drawing_hits_the_places_of_the_picture() {
    let pc = paint();
    let seen = look(&pc, None, "Paint", true).unwrap().seen;
    assert_eq!(
        draw(&pc, seen.as_ref(), LINE, "Linie", true),
        Ok(Outcome::Drawn)
    );
    assert_eq!(*pc.dragged.borrow(), [vec![(-200, 100), (1799, 1099)]]);
    assert!(pc.asked.borrow()[1].contains("ChatGPT schreibt dazu: „Linie“"));
}

#[test]
fn drawing_is_refused_unless_the_place_is_certain() {
    let pc = paint();
    assert_eq!(draw(&pc, None, LINE, "", true), Err(Failure::NoPicture));
    let seen = look(&pc, None, "Paint", true).unwrap().seen;
    for path in [
        &[(1.0, 1.0)][..],
        &[(1.0, 1.0), (1.0, 1.0)],
        &[(0.0, 0.0), (1000.1, 5.0)],
        &[(0.0, 0.0), (5.0, 501.0)],
        &[(0.0, 0.0), (f64::NAN, 5.0)],
        &[(0.0, 1.0); 401],
    ] {
        assert_eq!(
            draw(&pc, seen.as_ref(), path, "", true),
            Err(Failure::Invalid)
        );
    }
    // Moved since the picture was taken.
    pc.frame.set(Frame { x: 0, ..FRAME });
    assert_eq!(
        draw(&pc, seen.as_ref(), LINE, "", true),
        Err(Failure::Changed)
    );
    assert!(pc.dragged.borrow().is_empty());

    // winapp put a dialog next to the window, so places do not match.
    let pc = Fake {
        picture: (3000, 1000),
        ..paint()
    };
    assert_eq!(look(&pc, None, "Paint", true).unwrap().seen, None);
}

#[test]
fn drawing_is_refused_in_terminals_and_the_explorer() {
    for (process, app) in [("windowsterminal", "Terminal"), ("explorer", "Explorer")] {
        let pc = Fake::with(vec![window(process, app)]);
        let seen = look(&pc, None, app, true).unwrap().seen;
        assert_eq!(
            draw(&pc, seen.as_ref(), LINE, "", true),
            Err(Failure::AppBlocked)
        );
    }
}

/// The real machine with a user who always says yes.
#[cfg(windows)]
struct Always(Machine);
#[cfg(windows)]
impl Pc for Always {
    fn asks(&self, critical: bool) -> bool {
        self.0.asks(critical)
    }
    fn confirm(&self, text: &str, _: bool) -> bool {
        println!("question: {text}");
        true
    }
    fn start_apps(&self) -> Result<Vec<StartApp>, Failure> {
        let apps = self.0.start_apps();
        println!("start menu: {} apps", apps.as_ref().map_or(0, Vec::len));
        apps
    }
    fn launch(&self, app: &StartApp) -> Result<(), Failure> {
        println!("launch {app:?}");
        self.0.launch(app)
    }
    fn windows(&self) -> Vec<Window> {
        self.0.windows()
    }
    fn winapp(&self, v: &str, o: &[&str], a: &[&str]) -> Result<Option<Value>, Failure> {
        let out = self.0.winapp(v, o, a);
        println!("winapp ui {v} {o:?} {a:?} -> {out:?}");
        out
    }
    fn picture_path(&self) -> Result<PathBuf, Failure> {
        self.0.picture_path()
    }
    fn passing_picture_path(&self) -> Result<PathBuf, Failure> {
        self.0.passing_picture_path()
    }
    fn frame(&self, w: &Window) -> Option<Frame> {
        self.0.frame(w)
    }
    fn drag(&self, w: &Window, points: &[(i32, i32)]) -> Result<(), Failure> {
        self.0.drag(w, points)
    }
    fn stopped(&self) -> bool {
        self.0.stopped()
    }
    fn now(&self) -> Instant {
        self.0.now()
    }
    fn sleep(&self, d: Duration) {
        self.0.sleep(d)
    }
}

#[cfg(windows)]
#[test]
#[ignore = "needs an interactive Windows desktop"]
fn live_winapp_operates_notepad() {
    assert!(status(Trust::Always).winapp, "winapp not found");
    let pc = Always(Machine::new(
        Some(std::env::temp_dir()),
        Arc::default(),
        Level::default(),
    ));
    let mut opened = None;
    let mut go = |a: Action| perform(&pc, &mut opened, &a, false);
    let outcome = |r: Result<Report, Failure>| r.map(|r| r.outcome);

    // "Editor" is the German name: the alias has to find Notepad.
    assert_eq!(outcome(go(open("Editor"))), Ok(Outcome::Opened));
    // Looks like options and a response file, must arrive as text.
    let text = "--json @file \"Grüße\" 🐣";
    assert_eq!(outcome(go(write("notepad", text, None))), Ok(Outcome::Done));
    assert_eq!(
        outcome(go(write("notepad", "zwei", None))),
        Ok(Outcome::Done)
    );

    let report = go(photo("notepad")).unwrap();
    let picture = std::fs::read(report.path.unwrap()).unwrap();
    println!("screenshot: {} bytes", picture.len());
    assert!(picture.len() > 1000 && report.preview.is_some());

    assert_eq!(
        outcome(go(press_in("notepad", "No such button"))),
        Err(Failure::NotFound)
    );
    assert_eq!(
        outcome(go(press_in("notepad", "Maximize"))),
        Ok(Outcome::Clicked)
    );
    std::thread::sleep(Duration::from_secs(1));
    let window = find_window(&pc.windows(), "notepad").unwrap().unwrap();
    // The button's name changes only if the click really arrived.
    assert_eq!(
        controls(&pc, &window, "Restore", Some("Button"))
            .unwrap()
            .len(),
        1
    );
    std::thread::sleep(Duration::from_secs(1));

    // The mouse: dragging the free part of the title bar moves the window.
    assert_eq!(
        outcome(go(press_in("notepad", "Restore"))),
        Ok(Outcome::Clicked)
    );
    std::thread::sleep(Duration::from_secs(1));
    let seen = look(&pc, None, "notepad", false).unwrap();
    println!("controls: {:?}", seen.controls);
    let before = seen.seen.clone().expect("picture and window differ").frame;
    let path = [(600.0, 14.0), (620.0, 30.0), (680.0, 60.0)];
    assert_eq!(
        draw(&pc, seen.seen.as_ref(), &path, "move", false),
        Ok(Outcome::Drawn)
    );
    std::thread::sleep(Duration::from_secs(1));
    let after = pc.frame(&window).unwrap();
    println!("window: {before:?} -> {after:?}");
    assert!(after.x > before.x && after.y > before.y);
}

/// The wish of the first user, without ChatGPT: open Paint, look, draw a circle.
#[cfg(windows)]
#[test]
#[ignore = "needs an interactive Windows desktop with Paint"]
fn live_paint_circle() {
    let pc = Always(Machine::new(None, Arc::default(), Level::default()));
    if find_app(&pc.start_apps().unwrap(), "Paint").is_err() {
        println!("SKIPPED: no Paint on this Windows");
        return;
    }
    let mut opened = None;
    perform(&pc, &mut opened, &open("Paint"), false).unwrap();
    std::thread::sleep(Duration::from_secs(8));
    let shot = |name: &str| {
        let look = look(&pc, opened, "Paint", false).unwrap();
        if let Some(folder) = std::env::var_os("PET_LIVE_SHOTS") {
            use base64::Engine;
            let data = look.image.split_once(',').unwrap().1;
            let png = base64::engine::general_purpose::STANDARD.decode(data);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(Path::new(&folder).join(name), png.unwrap()).unwrap();
        }
        look
    };
    let before = shot("paint-before.png");
    println!("controls: {:?}", before.controls);
    let circle: Vec<(f64, f64)> = (0..=72)
        .map(|i| (f64::from(i) * 5.0).to_radians())
        .map(|a| (400.0 + 80.0 * a.cos(), 350.0 + 80.0 * a.sin()))
        .collect();
    assert_eq!(
        draw(&pc, before.seen.as_ref(), &circle, "circle", false),
        Ok(Outcome::Drawn)
    );
    std::thread::sleep(Duration::from_secs(1));
    assert_ne!(before.image, shot("paint-after.png").image);
}
