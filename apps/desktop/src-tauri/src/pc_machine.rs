//! The real machine behind `pc_control.rs`: Windows calls and `winapp`.

use crate::pc_control::{Failure, Pc, StartApp, Window};
use serde_json::Value;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const CALL_TIMEOUT: Duration = Duration::from_secs(15);
const PICTURE_FOLDER: &str = "pet-agent";

pub struct Machine {
    pictures: Option<PathBuf>,
}

impl Machine {
    pub fn new(pictures: Option<PathBuf>) -> Self {
        Machine { pictures }
    }
}

/// winapp from its WinGet locations first, then PATH (absolute entries only,
/// never the current directory).
pub fn find_winapp() -> Option<PathBuf> {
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

impl Pc for Machine {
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
        run_json(cmd, CALL_TIMEOUT)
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
mod native {
    use super::{Failure, StartApp, Window};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
    use windows::Win32::System::Com::{
        COINIT_APARTMENTTHREADED, CoInitializeEx, CoTaskMemFree, CoUninitialize,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    use windows::Win32::UI::Shell::{
        BHID_EnumItems, FOLDERID_AppsFolder, IEnumShellItems, IShellItem, KF_FLAG_DEFAULT,
        SHGetKnownFolderItem, SIGDN, SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING,
        ShellExecuteW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IDYES, IsWindowVisible,
        MB_DEFBUTTON2, MB_ICONQUESTION, MB_SETFOREGROUND, MB_TOPMOST, MB_YESNO, MessageBoxW,
        SW_SHOWNORMAL,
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
        let _com = Com::new()?;
        let target = HSTRING::from(format!(r"shell:AppsFolder\{}", app.id));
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
    use super::{Failure, StartApp, Window};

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
}
