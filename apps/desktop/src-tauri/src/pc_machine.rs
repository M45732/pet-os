//! The real machine behind `pc_control.rs`: Windows calls and `winapp`.

use crate::pc_control::{Failure, Frame, Pc, StartApp, Window};
use crate::trust::Level;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const CALL_TIMEOUT: Duration = Duration::from_secs(15);
const PICTURE_FOLDER: &str = "pet-agent";

pub struct Machine {
    pictures: Option<PathBuf>,
    /// Set from outside when the user presses Stop.
    stop: Arc<AtomicBool>,
    trust: Level,
}

impl Machine {
    pub fn new(pictures: Option<PathBuf>, stop: Arc<AtomicBool>, trust: Level) -> Self {
        Machine {
            pictures,
            stop,
            trust,
        }
    }
}

/// The winapp that the setup puts next to the app (`tauri.windows.conf.json`).
/// No other copy is used, so nothing else named winapp.exe can take its place.
pub fn find_winapp() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    // Cargo puts test programs some folders below the app.
    let folders = if cfg!(test) { usize::MAX } else { 1 };
    exe.ancestors()
        .skip(1)
        .take(folders)
        .map(|folder| folder.join("winapp").join("winapp.exe"))
        .find(|exe| exe.is_file())
}

/// Opens an https page in the user's browser.
pub fn open_page(url: &str) -> Result<(), Failure> {
    if url.starts_with("https://") {
        native::open_page(url)
    } else {
        Err(Failure::Invalid)
    }
}

/// The native question, outside of a step.
pub fn confirm(text: &str, german: bool) -> bool {
    native::confirm(text, german)
}

impl Pc for Machine {
    fn asks(&self, critical: bool) -> bool {
        self.trust.get().asks(critical)
    }

    fn confirm(&self, text: &str, german: bool) -> bool {
        native::confirm(text, german)
    }

    fn start_apps(&self) -> Result<Vec<StartApp>, Failure> {
        native::start_apps()
    }

    fn launch(&self, app: &StartApp) -> Result<(), Failure> {
        native::launch(app)
    }

    fn windows(&self) -> Vec<Window> {
        native::windows()
    }

    fn winapp(
        &self,
        verb: &str,
        options: &[&str],
        values: &[&str],
    ) -> Result<Option<Value>, Failure> {
        let exe = find_winapp().ok_or(Failure::WinappMissing)?;
        let mut cmd = std::process::Command::new(exe);
        cmd.args(["ui", verb])
            .args(options)
            .arg("--json")
            .arg("--")
            .args(values)
            // What the pet does on this PC is nobody else's business.
            .env("WINAPP_CLI_TELEMETRY_OPTOUT", "1");
        // Something half pressed or half written would be worse than a short wait.
        let acts = matches!(verb, "invoke" | "set-value");
        run_json(cmd, CALL_TIMEOUT, || !acts && self.stopped())
    }

    fn picture_path(&self) -> Result<PathBuf, Failure> {
        let folder = self
            .pictures
            .as_ref()
            .ok_or(Failure::Failed)?
            .join(PICTURE_FOLDER);
        let time = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| Failure::Failed)?;
        Ok(folder.join(format!("screenshot-{}.png", time.as_millis())))
    }

    fn passing_picture_path(&self) -> Result<PathBuf, Failure> {
        let mut id = [0u8; 8];
        getrandom::fill(&mut id).map_err(|_| Failure::Failed)?;
        let name = format!("pet-agent-{:016x}.png", u64::from_be_bytes(id));
        Ok(std::env::temp_dir().join(name))
    }

    fn frame(&self, window: &Window) -> Option<Frame> {
        native::frame(window)
    }

    fn drag(&self, window: &Window, points: &[(i32, i32)]) -> Result<(), Failure> {
        native::drag(window, points, &self.stop)
    }

    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    fn now(&self) -> Instant {
        Instant::now()
    }

    fn sleep(&self, d: Duration) {
        std::thread::sleep(d)
    }
}

/// Runs a program without a shell or console window and parses its stdout.
/// `quit` ends it early.
fn run_json(
    mut cmd: std::process::Command,
    timeout: Duration,
    quit: impl Fn() -> bool,
) -> Result<Option<Value>, Failure> {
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
            Ok(None) if Instant::now() < deadline && !quit() => {
                std::thread::sleep(Duration::from_millis(20))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(if quit() {
                    Failure::Interrupted
                } else {
                    Failure::Failed
                });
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
mod native {
    use super::{Failure, Frame, StartApp, Window};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Dwm::{
        DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
    };
    use windows::Win32::System::Com::{
        COINIT_APARTMENTTHREADED, CoInitializeEx, CoTaskMemFree, CoUninitialize,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        INPUT, INPUT_0, INPUT_MOUSE, MOUSE_EVENT_FLAGS, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN,
        MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
        MOUSEEVENTF_VIRTUALDESK, MOUSEINPUT, SendInput,
    };
    use windows::Win32::UI::Shell::{
        BHID_EnumItems, FOLDERID_AppsFolder, IEnumShellItems, IShellItem, KF_FLAG_DEFAULT,
        SHGetKnownFolderItem, SIGDN, SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING,
        ShellExecuteW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GA_ROOT, GetAncestor, GetCursorPos, GetForegroundWindow, GetSystemMetrics,
        GetWindowTextW, GetWindowThreadProcessId, IDYES, IsWindowVisible, MB_DEFBUTTON2,
        MB_ICONQUESTION, MB_SETFOREGROUND, MB_TOPMOST, MB_YESNO, MessageBoxW, SM_CXVIRTUALSCREEN,
        SM_CYVIRTUALSCREEN, SM_SWAPBUTTON, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_SHOWNORMAL,
        SetForegroundWindow, WindowFromPoint,
    };
    use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR, w};

    pub fn confirm(text: &str, german: bool) -> bool {
        let title = HSTRING::from(if german {
            "Dein Pet fragt"
        } else {
            "Your pet asks"
        });
        // "No" is the default button: the Enter that sent the sentence, held a
        // moment too long, must not approve the action.
        let style = MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2 | MB_TOPMOST | MB_SETFOREGROUND;
        unsafe { MessageBoxW(None, &HSTRING::from(text), &title, style) == IDYES }
    }

    /// COM for one call on a worker thread.
    struct Com;
    impl Com {
        fn new() -> Result<Self, Failure> {
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            if hr.is_ok() {
                Ok(Com)
            } else {
                Err(Failure::Failed)
            }
        }
    }
    impl Drop for Com {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }

    fn display_name(item: &IShellItem, kind: SIGDN) -> Option<String> {
        unsafe {
            let raw = item.GetDisplayName(kind).ok()?;
            let text = raw.to_string().ok();
            CoTaskMemFree(Some(raw.0 as *const _));
            text
        }
    }

    /// The "Applications" folder: what the Start menu lists, in its language.
    pub fn start_apps() -> Result<Vec<StartApp>, Failure> {
        let _com = Com::new()?;
        let list = || -> windows::core::Result<Vec<StartApp>> {
            let mut out = Vec::new();
            unsafe {
                let folder: IShellItem =
                    SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None)?;
                let items: IEnumShellItems = folder.BindToHandler(None, &BHID_EnumItems)?;
                loop {
                    let mut next = [None];
                    let mut fetched = 0;
                    items.Next(&mut next, Some(&mut fetched))?;
                    let [Some(item)] = next else { break };
                    if let (Some(name), Some(id)) = (
                        display_name(&item, SIGDN_NORMALDISPLAY),
                        display_name(&item, SIGDN_PARENTRELATIVEPARSING),
                    ) {
                        out.push(StartApp { name, id });
                    }
                }
            }
            Ok(out)
        };
        list().map_err(|_| Failure::Failed)
    }

    pub fn launch(app: &StartApp) -> Result<(), Failure> {
        shell_open(&format!(r"shell:AppsFolder\{}", app.id))
    }

    pub fn open_page(url: &str) -> Result<(), Failure> {
        shell_open(url)
    }

    fn shell_open(target: &str) -> Result<(), Failure> {
        let _com = Com::new()?;
        let target = HSTRING::from(target);
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                &target,
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        // Documented contract: values above 32 mean success.
        if result.0 as isize > 32 {
            Ok(())
        } else {
            Err(Failure::AppNotInstalled)
        }
    }

    fn handle(window: &Window) -> HWND {
        HWND(window.hwnd as usize as *mut _)
    }

    /// The visible frame, which is also what a screenshot shows.
    pub fn frame(window: &Window) -> Option<Frame> {
        let mut r = RECT::default();
        unsafe {
            DwmGetWindowAttribute(
                handle(window),
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut r as *mut RECT as *mut _,
                size_of::<RECT>() as u32,
            )
            .ok()?;
        }
        Some(Frame {
            x: r.left,
            y: r.top,
            width: r.right - r.left,
            height: r.bottom - r.top,
        })
    }

    fn mouse(flags: MOUSE_EVENT_FLAGS, dx: i32, dy: i32) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    dwFlags: flags,
                    ..Default::default()
                },
            },
        }
    }

    /// Windows lets no other input in between the inputs of one call.
    fn send(inputs: &[INPUT]) -> Result<(), Failure> {
        let sent = unsafe { SendInput(inputs, size_of::<INPUT>() as i32) };
        if sent as usize == inputs.len() {
            Ok(())
        } else {
            Err(Failure::Failed)
        }
    }

    fn move_to((x, y): (i32, i32)) -> INPUT {
        // Absolute positions are 0..65536 across all monitors together.
        let (left, top, width, height) = unsafe {
            (
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_YVIRTUALSCREEN),
                GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1),
                GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1),
            )
        };
        // The middle of the pixel, so that rounding never hits the next one.
        let part = |at: i32, start: i32, size: i32| {
            ((i64::from(at - start) * 65536 + 32768) / i64::from(size)) as i32
        };
        mouse(
            MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            part(x, left, width),
            part(y, top, height),
        )
    }

    /// The user moved the mouse away from where the pet left it.
    fn nudged(from: (i32, i32)) -> bool {
        let mut at = POINT::default();
        let known = unsafe { GetCursorPos(&mut at) }.is_ok();
        !known || (at.x - from.0).abs().max((at.y - from.1).abs()) > NUDGE
    }

    /// Releases the button on every way out.
    struct Held(MOUSE_EVENT_FLAGS);
    impl Drop for Held {
        fn drop(&mut self) {
            let _ = send(&[mouse(self.0, 0, 0)]);
        }
    }

    /// Pixels between two mouse positions, and the pause after each.
    const STRIDE: i32 = 6;
    const PAUSE: Duration = Duration::from_millis(5);
    /// The mouse further away than this from where the pet left it: the user moved it.
    const NUDGE: i32 = 25;

    pub fn drag(window: &Window, points: &[(i32, i32)], stop: &AtomicBool) -> Result<(), Failure> {
        let hwnd = handle(window);
        let in_front = || unsafe { GetForegroundWindow() } == hwnd;
        let _ = unsafe { SetForegroundWindow(hwnd) };
        let start = Instant::now();
        while !in_front() {
            if start.elapsed() > Duration::from_secs(2) {
                return Err(Failure::Covered);
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        // Coming to the front takes a moment to show.
        std::thread::sleep(Duration::from_millis(250));
        let mut stops = vec![points[0]];
        for pair in points.windows(2) {
            let ((ax, ay), (bx, by)) = (pair[0], pair[1]);
            let n = ((bx - ax).abs().max((by - ay).abs()) / STRIDE).max(1);
            stops.extend((1..=n).map(|i| (ax + (bx - ax) * i / n, ay + (by - ay) * i / n)));
        }
        let on_window = |(x, y): (i32, i32)| unsafe {
            GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) == hwnd
        };
        if !stops.iter().all(|p| on_window(*p)) {
            return Err(Failure::Covered);
        }
        // With swapped buttons the physical right one is the main one.
        let (down, up) = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
            (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)
        } else {
            (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
        };
        send(&[move_to(stops[0])])?;
        std::thread::sleep(Duration::from_millis(80));
        // Checked where the button goes down, at the last moment.
        if !in_front() || !on_window(stops[0]) {
            return Err(Failure::Covered);
        }
        if nudged(stops[0]) || stop.load(Ordering::Relaxed) {
            return Err(Failure::Interrupted);
        }
        let held = Held(up);
        // Together, so that the button goes down exactly at the checked place.
        send(&[move_to(stops[0]), mouse(down, 0, 0)])?;
        std::thread::sleep(Duration::from_millis(50));
        let mut last = stops[0];
        for stop_at in &stops[1..] {
            if nudged(last) || !in_front() || stop.load(Ordering::Relaxed) {
                return Err(Failure::Interrupted);
            }
            // Something may have come up over the path meanwhile.
            if !on_window(*stop_at) {
                return Err(Failure::Covered);
            }
            send(&[move_to(*stop_at)])?;
            last = *stop_at;
            std::thread::sleep(PAUSE);
        }
        std::thread::sleep(Duration::from_millis(50));
        drop(held);
        Ok(())
    }

    fn process_name(hwnd: HWND) -> Option<String> {
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let read = QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            );
            let _ = CloseHandle(process);
            read.ok()?;
            let path = String::from_utf16_lossy(&buf[..len as usize]).to_lowercase();
            let file = path.rsplit('\\').next()?;
            Some(file.strip_suffix(".exe").unwrap_or(file).to_string())
        }
    }

    unsafe extern "system" fn collect(hwnd: HWND, out: LPARAM) -> BOOL {
        let out = unsafe { &mut *(out.0 as *mut Vec<Window>) };
        unsafe {
            // Suspended Store apps keep an invisible ("cloaked") window.
            let mut cloaked = 0u32;
            let _ = DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut _,
                size_of::<u32>() as u32,
            );
            let mut title = [0u16; 512];
            let len = GetWindowTextW(hwnd, &mut title) as usize;
            if IsWindowVisible(hwnd).as_bool() && cloaked == 0 && len > 0 {
                out.push(Window {
                    hwnd: hwnd.0 as usize as u64,
                    title: String::from_utf16_lossy(&title[..len]),
                    process: process_name(hwnd).unwrap_or_default(),
                });
            }
        }
        true.into()
    }

    /// EnumWindows goes from the front to the back.
    pub fn windows() -> Vec<Window> {
        let mut out: Vec<Window> = Vec::new();
        let _ = unsafe { EnumWindows(Some(collect), LPARAM(&mut out as *mut _ as isize)) };
        out
    }
}

#[cfg(not(windows))]
mod native {
    use super::{Failure, Frame, StartApp, Window};
    use std::sync::atomic::AtomicBool;

    pub fn confirm(_text: &str, _german: bool) -> bool {
        false
    }
    pub fn start_apps() -> Result<Vec<StartApp>, Failure> {
        Err(Failure::Unsupported)
    }
    pub fn launch(_app: &StartApp) -> Result<(), Failure> {
        Err(Failure::Unsupported)
    }
    pub fn windows() -> Vec<Window> {
        Vec::new()
    }
    pub fn open_page(_url: &str) -> Result<(), Failure> {
        Err(Failure::Unsupported)
    }
    pub fn frame(_window: &Window) -> Option<Frame> {
        None
    }
    pub fn drag(
        _window: &Window,
        _points: &[(i32, i32)],
        _stop: &AtomicBool,
    ) -> Result<(), Failure> {
        Err(Failure::Unsupported)
    }
}
