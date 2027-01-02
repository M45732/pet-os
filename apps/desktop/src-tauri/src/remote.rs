//! Commands from the web app (ADR 0031). The user types a sentence in the
//! browser; this module fetches it from our own API, runs it with the same
//! rules as a sentence typed here, and reports back what happens.
//!
//! The WebView only says "look for a command now" and lends the two keys of
//! this device. It never sees or passes on the command, and the question of a
//! step is answered in the browser of another session, never in the WebView.
//! Web control is off until the user switches it on in a native dialog, and each
//! browser needs one native yes here before its first command runs.

use crate::chatgpt::AiFailure;
use crate::pc_control::{self, Action, Failure, Frame, Pc, StartApp, Window};
use crate::pet_task::{Ending, Event};
use crate::secrets::SecretStore;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Holds the id of the device that takes commands, then the sessions of the
/// browsers allowed to send them, separated by commas. As in `trust.rs`, the colon
/// keeps every version of the WebView's `secret_*` commands away from it.
const KEY: &str = "pc-control:remote";

const REQUEST_TIME: Duration = Duration::from_secs(10);
const MAX_REPLY_BYTES: u64 = 256 * 1024;
/// The server allows this many steps in one report.
const MAX_STEPS: usize = 40;
const MAX_QUESTION_CHARS: usize = 2000;
/// Allowed browsers; the oldest one makes room. The Windows credential store
/// takes 2560 bytes.
const MAX_BROWSERS: usize = 20;
/// After this many refusals unknown browsers no longer open a question, so
/// that nobody can flood the screen.
const MAX_REFUSALS: usize = 3;
/// Longer than the server keeps a question open, and past the time after which
/// `pc_control.rs` calls a question expired.
const ANSWER_WAIT: Duration = Duration::from_secs(61);

/// How often the running command talks to the server.
#[derive(Clone, Copy)]
struct Pace {
    beat: Duration,
    /// Between two reports. The server takes 60 a minute from each PC; more would
    /// be refused and look like a lost connection.
    gap: Duration,
    /// Without contact for this long nobody could stop the pet: it stops itself.
    lost: Duration,
    /// Before trying the last report again.
    retry: Duration,
}
const PACE: Pace = Pace {
    beat: Duration::from_secs(2),
    gap: Duration::from_secs(1),
    lost: Duration::from_secs(20),
    retry: Duration::from_secs(2),
};
const LAST_REPORT_TRIES: usize = 5;

/// The API this app was built for (`build.rs`). Never taken from the WebView.
pub fn origin() -> Option<&'static str> {
    option_env!("VITE_API_BASE_URL").and_then(checked_origin)
}

fn checked_origin(url: &str) -> Option<&str> {
    let parsed = url::Url::parse(url).ok()?;
    let local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1"));
    let ok = parsed.scheme() == "https" || (cfg!(debug_assertions) && local);
    ok.then(|| url.trim_end_matches('/'))
}

/// The keys of this device, renewed by the WebView with every poll.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Keys {
    /// The user's session.
    pub access: String,
    /// `<device id>.<secret>`.
    pub device: String,
}

impl Keys {
    fn device_id(&self) -> &str {
        self.device.split('.').next().unwrap_or("")
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Status {
    /// Built with an address of our API.
    available: bool,
    /// The device that takes commands from the web; null = switched off.
    device: Option<String>,
    /// The sentence that runs right now.
    running: Option<String>,
}

/// Browsers by the id of their session, which our server reads from the login.
#[derive(Default)]
struct Browsers {
    allowed: Vec<String>,
    /// Until it is switched off or the app ends.
    refused: Vec<String>,
    /// A question about a new browser is on the screen.
    asking: bool,
}

/// The switch and what runs right now, shared by both windows' commands.
#[derive(Clone, Default)]
pub struct Remote {
    device: Arc<Mutex<Option<String>>>,
    /// Locked after `device` where both are needed.
    browsers: Arc<Mutex<Browsers>>,
    /// Counts how often it was switched off.
    offs: Arc<AtomicUsize>,
    keys: Arc<Mutex<Keys>>,
    running: Arc<Mutex<Option<String>>>,
    polling: Arc<AtomicBool>,
    pub stop: Arc<AtomicBool>,
}

fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(|e| e.into_inner())
}

fn is_id(id: &str) -> bool {
    id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

impl Remote {
    pub fn load(store: &impl SecretStore) -> Self {
        let saved = store.get(KEY).ok().flatten().unwrap_or_default();
        let mut ids = saved.split(',').map(str::to_string);
        let remote = Remote::default();
        *held(&remote.device) = ids.next().filter(|d| is_id(d));
        held(&remote.browsers).allowed = ids.filter(|b| is_id(b)).take(MAX_BROWSERS).collect();
        remote
    }

    pub fn status(&self) -> Status {
        Status {
            available: origin().is_some(),
            device: held(&self.device).clone(),
            running: held(&self.running).clone(),
        }
    }

    /// Lets this device take commands. `confirm` is the native question. The
    /// choice belongs to one device id: with another account it is off again.
    pub fn switch_on(
        &self,
        store: &impl SecretStore,
        device: &str,
        german: bool,
        confirm: impl FnOnce(&str) -> bool,
    ) -> Result<(), Failure> {
        if !is_id(device) {
            return Err(Failure::Invalid);
        }
        if held(&self.device).as_deref() == Some(device) {
            return Ok(());
        }
        let offs = self.offs.load(Ordering::SeqCst);
        if !confirm(question(german)) {
            return Err(Failure::Denied);
        }
        let mut current = held(&self.device);
        // Switched off while the question was open: the late yes no longer counts.
        if self.offs.load(Ordering::SeqCst) != offs {
            return Err(Failure::Denied);
        }
        store.set(KEY, device).map_err(|_| Failure::Failed)?;
        *current = Some(device.into());
        *held(&self.browsers) = Browsers::default();
        Ok(())
    }

    /// Asks at this PC about a browser that sent its first command. One yes is
    /// kept until web control is switched off here.
    pub fn allow_browser(
        &self,
        store: &impl SecretStore,
        browser: &str,
        german: bool,
        confirm: impl FnOnce(&str) -> bool,
    ) -> bool {
        {
            let mut browsers = held(&self.browsers);
            if browsers.allowed.iter().any(|b| b == browser) {
                return true;
            }
            if browsers.asking || browsers.refuses(browser) {
                return false;
            }
            browsers.asking = true;
        }
        let offs = self.offs.load(Ordering::SeqCst);
        let yes = confirm(&browser_question(browser, german));
        let current = held(&self.device);
        let mut browsers = held(&self.browsers);
        browsers.asking = false;
        // Switched off while the question was open: the late answer no longer counts.
        let device = match &*current {
            Some(device) if self.offs.load(Ordering::SeqCst) == offs => device,
            _ => return false,
        };
        if !yes {
            browsers.refused.push(browser.into());
            return false;
        }
        let mut allowed = browsers.allowed.clone();
        allowed.push(browser.into());
        if allowed.len() > MAX_BROWSERS {
            allowed.remove(0);
        }
        let saved = format!("{device},{}", allowed.join(","));
        if store.set(KEY, &saved).is_err() {
            return false;
        }
        browsers.allowed = allowed;
        true
    }

    /// Counts at once and stops a running command, even if it cannot be saved.
    pub fn switch_off(&self, store: &impl SecretStore) -> Result<(), Failure> {
        let mut current = held(&self.device);
        self.offs.fetch_add(1, Ordering::SeqCst);
        *current = None;
        {
            let mut browsers = held(&self.browsers);
            browsers.allowed.clear();
            browsers.refused.clear();
        }
        self.stop.store(true, Ordering::Relaxed);
        store.delete(KEY).map_err(|_| Failure::Failed)
    }

    /// Fetches and runs a waiting command; false if there was none. While one
    /// runs, further polls only renew the keys.
    pub fn poll(
        &self,
        keys: Keys,
        server: &impl Server,
        busy: impl Fn() -> bool,
        changed: impl Fn(),
        new_browser: impl FnOnce(String),
        work: impl FnOnce(&Command, &Line) -> End,
    ) -> bool {
        if held(&self.device).as_deref() != Some(keys.device_id()) {
            return false;
        }
        *held(&self.keys) = keys;
        // Something typed here runs: the command waits for the next poll.
        if busy() || self.polling.swap(true, Ordering::Acquire) {
            return false;
        }
        let _polling = Release(&self.polling);
        self.stop.store(false, Ordering::Relaxed);
        // Switched off in between: nothing may start.
        if held(&self.device).is_none() {
            return false;
        }
        let Ok(Some(command)) = server.claim() else {
            return false;
        };
        let refused = {
            let browsers = held(&self.browsers);
            if browsers.allowed.contains(&command.browser) {
                None
            } else {
                Some(browsers.refuses(&command.browser))
            }
        };
        if let Some(refused) = refused {
            // Ends at once instead of waiting: nothing runs later unexpectedly.
            let reason = if refused {
                "browser_refused"
            } else {
                "browser_new"
            };
            let end = report("failed", &Progress::default(), None, Some(reason));
            if !refused {
                new_browser(command.browser.clone());
            }
            last_report(server, &command.id, &end, PACE);
            return true;
        }
        *held(&self.running) = Some(command.text.clone());
        changed();
        follow(server, &command, &self.stop, PACE, work);
        *held(&self.running) = None;
        changed();
        true
    }
}

impl Browsers {
    fn refuses(&self, browser: &str) -> bool {
        self.refused.iter().any(|b| b == browser) || self.refused.len() >= MAX_REFUSALS
    }
}

struct Release<'a>(&'a AtomicBool);
impl Drop for Release<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn question(german: bool) -> &'static str {
    if german {
        "Darf dein Pet auf diesem PC ausführen, was du in der Web-App eintippst?\n\nJeder Browser braucht hier zuerst einmal dein Ja. Danach gilt die Stufe, die du hier eingestellt hast, und Fragen beantwortest du im Browser. Bei „Volle Freigabe“ gibt es keine Fragen: Wer einen erlaubten Browser benutzt, kann dann diesen PC bedienen, auch mit den MCP-Servern, die du hier freigeschaltet hast.\n\nTerminals und Passwortfelder bleiben gesperrt. Du kannst das hier jederzeit ausschalten."
    } else {
        "May your pet do on this PC what you type in the web app?\n\nEach browser first needs your yes here once. Then the level of trust that you chose here applies, and you answer questions in the browser. With “Full access” there are no questions: whoever uses an allowed browser can then operate this PC, also with the MCP servers you allowed here.\n\nTerminals and password fields stay blocked. You can switch this off here at any time."
    }
}

/// The page in the browser shows the same code (`browserCode` in packages/core).
fn browser_code(browser: &str) -> String {
    let start: String = browser.chars().take(8).collect::<String>().to_uppercase();
    format!("{}-{}", &start[..4], &start[4..])
}

fn browser_question(browser: &str, german: bool) -> String {
    let code = browser_code(browser);
    if german {
        format!(
            "Ein neuer Browser möchte diesen PC bedienen. Erlauben?\n\nCode: {code}\n\nSag nur Ja, wenn du gerade selbst etwas auf der Seite „PC“ der Web-App abgeschickt hast und dort derselbe Code steht. Danach fragt dein Pet bei diesem Browser nicht mehr danach, bis du ihn dort abmeldest oder die Bedienung aus dem Web hier ausschaltest."
        )
    } else {
        format!(
            "A new browser wants to operate this PC. Allow it?\n\nCode: {code}\n\nOnly say yes if you have just sent something on the page “PC” of the web app yourself and it shows the same code. Your pet will not ask about this browser again until you sign out there or switch off control from the web here."
        )
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Command {
    pub id: String,
    /// The session of the browser that sent it.
    browser: String,
    pub text: String,
    /// Steps from the fixed rules; null if only ChatGPT can read the sentence.
    /// Parsed later, so that a plan we cannot read is answered, not lost.
    #[serde(default)]
    plan: Option<Value>,
    /// What was said and done before; only information for ChatGPT (ADR 0037).
    #[serde(default)]
    pub context: Option<String>,
}

impl Command {
    pub fn plan(&self) -> Result<Option<Vec<Action>>, Failure> {
        let steps: Option<Vec<Action>> = match &self.plan {
            Some(plan) => serde_json::from_value(plan.clone()).map_err(|_| Failure::Invalid)?,
            None => None,
        };
        match steps {
            Some(s) if s.is_empty() || s.len() > MAX_STEPS => Err(Failure::Invalid),
            steps => Ok(steps),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Reply {
    stop: bool,
    answer: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trouble {
    /// The server does not want this device or command (any more).
    Refused,
    Unreachable,
}

pub trait Server: Sync {
    fn claim(&self) -> Result<Option<Command>, Trouble>;
    fn report(&self, id: &str, report: &Value) -> Result<Reply, Trouble>;
}

/// Our API over TLS.
pub struct Api {
    origin: &'static str,
    agent: ureq::Agent,
    keys: Arc<Mutex<Keys>>,
}

impl Api {
    pub fn new(remote: &Remote) -> Option<Self> {
        Some(Api {
            origin: origin()?,
            agent: crate::chatgpt::agent(),
            keys: remote.keys.clone(),
        })
    }

    fn post(&self, path: &str, body: &Value) -> Result<Value, Trouble> {
        use std::io::Read;
        let keys = held(&self.keys).clone();
        let response = self
            .agent
            .post(format!("{}/api/v1/devices/pc-commands/{path}", self.origin))
            .config()
            .timeout_global(Some(REQUEST_TIME))
            .build()
            .header("Authorization", format!("Bearer {}", keys.access))
            .header("x-device-token", &keys.device)
            .content_type("application/json")
            .send(body.to_string().as_bytes())
            .map_err(|_| Trouble::Unreachable)?;
        match response.status().as_u16() {
            200 => {
                let body = response.into_body().into_reader().take(MAX_REPLY_BYTES);
                serde_json::from_reader(body).map_err(|_| Trouble::Unreachable)
            }
            // The next poll brings a fresh session; 429 is over after a while.
            401 | 408 | 429 | 500.. => Err(Trouble::Unreachable),
            _ => Err(Trouble::Refused),
        }
    }
}

impl Server for Api {
    fn claim(&self) -> Result<Option<Command>, Trouble> {
        let reply = self.post("claim", &json!({}))?;
        let command: Option<Command> =
            serde_json::from_value(reply["command"].clone()).map_err(|_| Trouble::Refused)?;
        // The id becomes part of an address.
        Ok(command.filter(|c| is_id(&c.id) && is_id(&c.browser)))
    }

    fn report(&self, id: &str, report: &Value) -> Result<Reply, Trouble> {
        let reply = self.post(&format!("{id}/report"), report)?;
        serde_json::from_value(reply).map_err(|_| Trouble::Unreachable)
    }
}

/// `PC_NEEDS_INPUT` in packages/protocol.
const NEEDS_INPUT: &str = "needs_input";

/// How a command ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum End {
    Completed(Option<String>),
    /// The pet cannot go on without an answer to this question (ADR 0041).
    Asks(String),
    /// The snake_case name of a `Failure` or `AiFailure`, or `not_understood`.
    Failed(String),
}

impl End {
    pub fn failed(reason: &impl Serialize) -> Self {
        End::Failed(word(reason))
    }
}

fn word(value: &impl Serialize) -> String {
    match serde_json::to_value(value) {
        Ok(Value::String(s)) => s,
        _ => "failed".into(),
    }
}

#[derive(Default)]
struct Progress {
    steps: Vec<Value>,
    question: Option<(String, String)>,
    answer: Option<bool>,
    /// Something new since the last report.
    news: bool,
    over: bool,
}

/// Between the running command and the thread that talks to the server.
pub struct Line<'a> {
    progress: Mutex<Progress>,
    changed: Condvar,
    stop: &'a AtomicBool,
}

impl Line<'_> {
    fn tell(&self, change: impl FnOnce(&mut Progress)) {
        let mut progress = held(&self.progress);
        change(&mut progress);
        progress.news = true;
        self.changed.notify_all();
    }

    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    pub fn step(&self, action: &impl Serialize) {
        let step = json!({"action": action, "state": {"kind": "running"}});
        self.tell(|p| {
            if p.steps.len() < MAX_STEPS {
                p.steps.push(step)
            }
        });
    }

    fn settle(&self, state: Value) {
        self.tell(|p| {
            if let Some(last) = p.steps.last_mut() {
                last["state"] = state;
            }
        });
    }

    /// What the fixed rules or ChatGPT did. Pictures and paths stay on this PC.
    pub fn show(&self, event: &Event) {
        match event {
            Event::Step { action } => self.step(action),
            Event::Done { report } => {
                self.settle(json!({"kind": "done", "outcome": report.outcome()}))
            }
            Event::Failed { failure } => self.settle(json!({"kind": "failed", "failure": failure})),
        }
    }

    /// The failure of the last step, if it failed.
    fn last_failure(&self) -> Option<String> {
        let progress = held(&self.progress);
        let state = &progress.steps.last()?["state"];
        state["failure"].as_str().map(str::to_string)
    }

    /// Puts a question to the user's browser. Only an explicit yes is a yes.
    fn ask(&self, text: &str, wait: Duration) -> bool {
        let Some(id) = uuid() else { return false };
        let text = text.chars().take(MAX_QUESTION_CHARS).collect();
        self.tell(|p| (p.question, p.answer) = (Some((id, text)), None));
        let until = Instant::now() + wait;
        let mut progress = held(&self.progress);
        while progress.answer.is_none() && !self.stopped() && Instant::now() < until {
            let short = Duration::from_millis(100);
            progress = self
                .changed
                .wait_timeout(progress, short)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
        let answer = progress.answer.take();
        progress.question = None;
        progress.news = true;
        drop(progress);
        self.changed.notify_all();
        answer == Some(true) && !self.stopped()
    }

    /// Reports until the command is over.
    fn beat(&self, server: &impl Server, id: &str, pace: Pace) {
        let mut contact = Instant::now();
        loop {
            let (report, asked) = {
                let mut progress = held(&self.progress);
                if progress.over {
                    return;
                }
                progress.news = false;
                let asked = progress.question.as_ref().map(|q| q.0.clone());
                (report("running", &progress, None, None), asked)
            };
            match server.report(id, &report) {
                Ok(reply) => {
                    contact = Instant::now();
                    if reply.stop {
                        self.stop.store(true, Ordering::Relaxed);
                    }
                    let mut progress = held(&self.progress);
                    // Never counts for another question than the one it was given to.
                    let open = progress.question.as_ref().map(|q| &q.0);
                    if reply.answer.is_some() && open == asked.as_ref() {
                        progress.answer = reply.answer;
                        self.changed.notify_all();
                    }
                }
                Err(Trouble::Refused) => self.stop.store(true, Ordering::Relaxed),
                Err(Trouble::Unreachable) => {
                    if contact.elapsed() > pace.lost {
                        self.stop.store(true, Ordering::Relaxed);
                    }
                }
            }
            std::thread::sleep(pace.gap);
            let progress = held(&self.progress);
            let _ = self
                .changed
                .wait_timeout_while(progress, pace.beat, |p| !p.news && !p.over);
        }
    }
}

fn report(status: &str, p: &Progress, message: Option<&str>, failure: Option<&str>) -> Value {
    json!({
        "status": status,
        "steps": p.steps,
        "question": p.question.as_ref().map(|(id, text)| json!({"id": id, "text": text})),
        "message": message,
        "failure": failure,
    })
}

/// Runs `work` while a second thread reports, then sends the result.
fn follow(
    server: &impl Server,
    command: &Command,
    stop: &AtomicBool,
    pace: Pace,
    work: impl FnOnce(&Command, &Line) -> End,
) {
    let line = Line {
        progress: Mutex::default(),
        changed: Condvar::new(),
        stop,
    };
    let end = std::thread::scope(|threads| {
        threads.spawn(|| line.beat(server, &command.id, pace));
        let end = work(command, &line);
        line.tell(|p| p.over = true);
        end
    });
    let progress = held(&line.progress);
    let last = match &end {
        _ if line.stopped() => report("cancelled", &progress, None, None),
        End::Completed(message) => report("completed", &progress, message.as_deref(), None),
        // Not "failed": older web apps show the question as the last words.
        End::Asks(question) => report("completed", &progress, Some(question), Some(NEEDS_INPUT)),
        End::Failed(reason) => report("failed", &progress, None, Some(reason)),
    };
    last_report(server, &command.id, &last, pace);
}

fn last_report(server: &impl Server, id: &str, last: &Value, pace: Pace) {
    for n in 0..LAST_REPORT_TRIES {
        if server.report(id, last) != Err(Trouble::Unreachable) {
            return;
        }
        std::thread::sleep(pace.retry * n as u32);
    }
}

/// The steps of the fixed rules, in order; the first failure ends them.
pub fn run_plan(
    pc: &impl Pc,
    opened: &mut Option<Instant>,
    plan: &[Action],
    german: bool,
    line: &Line,
) -> End {
    for action in plan {
        if line.stopped() {
            break;
        }
        line.step(action);
        match pc_control::perform(pc, opened, action, german) {
            Ok(report) => line.show(&Event::Done { report }),
            Err(failure) => {
                line.show(&Event::Failed { failure });
                return End::failed(&failure);
            }
        }
    }
    End::Completed(None)
}

/// What ChatGPT's end means for the user in the browser.
pub fn ended(result: Result<Ending, AiFailure>, line: &Line) -> End {
    match result {
        // No last words: a step was refused or too many failed.
        Ok(Ending { message, .. }) if message.trim().is_empty() => match line.last_failure() {
            Some(failure) => End::Failed(failure),
            None => End::Completed(None),
        },
        Ok(Ending {
            message,
            asks: true,
        }) => End::Asks(message),
        Ok(Ending { message, .. }) => End::Completed(Some(message)),
        Err(failure) => End::failed(&failure),
    }
}

/// Simple sentences run without ChatGPT. Writing is the exception: "write a
/// poem" must not type the words "a poem" (as in the panel, `planWithoutAi`).
pub fn needs_chatgpt(plan: Option<&[Action]>, ready: bool) -> bool {
    match plan {
        None => true,
        Some(steps) => ready && steps.iter().any(|a| matches!(a, Action::Type { .. })),
    }
}

/// This PC, but questions go to the user's browser instead of its screen.
pub struct FromWeb<'a, P> {
    pub pc: P,
    pub line: &'a Line<'a>,
}

impl<P: Pc> Pc for FromWeb<'_, P> {
    /// The level set on this PC applies unchanged (the owner's decision, ADR 0031).
    fn asks(&self, critical: bool) -> bool {
        self.pc.asks(critical)
    }
    fn confirm(&self, text: &str, _german: bool) -> bool {
        self.line.ask(text, ANSWER_WAIT)
    }
    fn start_apps(&self) -> Result<Vec<StartApp>, Failure> {
        self.pc.start_apps()
    }
    fn launch(&self, app: &StartApp) -> Result<(), Failure> {
        self.pc.launch(app)
    }
    fn windows(&self) -> Vec<Window> {
        self.pc.windows()
    }
    fn winapp(
        &self,
        verb: &str,
        options: &[&str],
        values: &[&str],
    ) -> Result<Option<Value>, Failure> {
        self.pc.winapp(verb, options, values)
    }
    fn picture_path(&self) -> Result<PathBuf, Failure> {
        self.pc.picture_path()
    }
    fn passing_picture_path(&self) -> Result<PathBuf, Failure> {
        self.pc.passing_picture_path()
    }
    fn frame(&self, window: &Window) -> Option<Frame> {
        self.pc.frame(window)
    }
    fn drag(&self, window: &Window, points: &[(i32, i32)]) -> Result<(), Failure> {
        self.pc.drag(window, points)
    }
    fn stopped(&self) -> bool {
        self.line.stopped() || self.pc.stopped()
    }
    fn now(&self) -> Instant {
        self.pc.now()
    }
    fn sleep(&self, d: Duration) {
        self.pc.sleep(d)
    }
}

/// Random (version 4).
pub fn uuid() -> Option<String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).ok()?;
    b[6] = b[6] & 0x0f | 0x40;
    b[8] = b[8] & 0x3f | 0x80;
    let hex: String = b.iter().map(|b| format!("{b:02x}")).collect();
    let parts = [
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..],
    ];
    Some(parts.join("-"))
}

#[cfg(test)]
#[path = "remote_tests.rs"]
mod tests;
