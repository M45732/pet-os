//! The local voice (ADR 0040): Kyutai's Pocket TTS as a program of its own next
//! to the app. Model and voices are downloaded when the user asks for them;
//! after that no text and no sound leaves the PC.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// One fixed state of huggingface.co/kyutai/pocket-tts-without-voice-cloning (CC BY 4.0).
const SOURCE: &str = "https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve/0fc18535ef60b43603130f82832a2b6dbbe6b04b/languages";

struct Part {
    path: &'static str,
    bytes: u64,
    sha256: &'static str,
}

const fn part(path: &'static str, bytes: u64, sha256: &'static str) -> Part {
    Part {
        path,
        bytes,
        sha256,
    }
}

struct Pack {
    id: &'static str,
    /// The engine's settings for this model, taken over from Pocket TTS 4.0.2.
    config: &'static str,
    parts: &'static [Part],
}

/// The voices are CC0 recordings (huggingface.co/kyutai/tts-voices).
const VOICES: [&str; 4] = ["caro_davy", "estelle", "marius", "peter_yearsley"];

static GERMAN: Pack = Pack {
    id: "german",
    config: include_str!("../voice/german.yaml"),
    parts: &[
        part(
            "model.safetensors",
            219_029_196,
            "9fe42605604832349e3f495177bde56b77ae8fee73b2ed4b63236092ccde7621",
        ),
        part(
            "tokenizer.json",
            245_966,
            "2d77849811e3d1b6ae80e5b11b203f57e1847901104d8a0573b34f46f8dddb53",
        ),
        part(
            "embeddings/caro_davy.safetensors",
            5_064_504,
            "1f19753a2d06366db2dc261bf9026f582836cde579fea9857a21e9f28c474362",
        ),
        part(
            "embeddings/estelle.safetensors",
            7_571_256,
            "ea90dd538585661872343983fdf5ccff64e0013d749675d7dff81fcfe4dbe747",
        ),
        part(
            "embeddings/marius.safetensors",
            6_244_152,
            "1919d2fed89aa8f894753569fe15079f20abc4c9859ed9da889c8b282b244449",
        ),
        part(
            "embeddings/peter_yearsley.safetensors",
            3_639_088,
            "50360c335454f22bb80353e83070f33ccb08d7223449855f4078a3ebce6ca70d",
        ),
    ],
};

static ENGLISH: Pack = Pack {
    id: "english",
    config: include_str!("../voice/english.yaml"),
    parts: &[
        part(
            "model.safetensors",
            219_029_196,
            "4c56cbd171c63e8a26ea61f5d48b8a0cd8f3c51f4652c0ab9a19bfcced8c931d",
        ),
        part(
            "tokenizer.json",
            245_020,
            "f498428e1eafee50492f7be13dc9bfafcfc12e508cd0eb1b01c92ecd5d8c6687",
        ),
        part(
            "embeddings/caro_davy.safetensors",
            5_064_504,
            "90309a130521328aa79f33b5ccc6008ba26163f621967455c0ed5c7b9e2854fd",
        ),
        part(
            "embeddings/estelle.safetensors",
            7_571_256,
            "20c008682e0ffff57fc642fa8c61f711b1789bd0f42c50d0d0c5e55ae09fbc67",
        ),
        part(
            "embeddings/marius.safetensors",
            6_244_152,
            "05621a1fa88bfe110063dd6fd206d0262891e374a36a04edc309317e961f14c9",
        ),
        part(
            "embeddings/peter_yearsley.safetensors",
            3_639_088,
            "f0eb3f23bb8e2ce5203a27ee4369ebeba07eda564cecebd84ccbdb4d9507cbca",
        ),
    ],
};

fn pack(german: bool) -> &'static Pack {
    if german { &GERMAN } else { &ENGLISH }
}

impl Pack {
    fn bytes(&self) -> u64 {
        self.parts.iter().map(|p| p.bytes).sum()
    }

    /// Files get their name only after their check sum was right, so the size
    /// is enough here.
    fn complete(&self, folder: &Path) -> bool {
        self.parts
            .iter()
            .all(|p| has(&folder.join(self.id).join(p.path), p.bytes))
    }
}

fn has(file: &Path, bytes: u64) -> bool {
    file.metadata()
        .is_ok_and(|m| m.is_file() && m.len() == bytes)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceFailure {
    /// No engine in this build, or the voice was not downloaded yet.
    Missing,
    Offline,
    /// The download is not the file we know.
    Damaged,
    Disk,
    Stopped,
    Busy,
    Failed,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Status {
    /// This build brings the program that speaks.
    engine: bool,
    /// Model and voices for this language are on this PC.
    ready: bool,
    /// Size of the download.
    pub bytes: u64,
}

/// A sentence is at most 300 letters; written-out numbers make it longer.
const MAX_TEXT: usize = 4_000;
/// Two minutes of sound; the engine makes 24,000 samples of two bytes a second.
const MAX_SOUND: u64 = 2 * 60 * SAMPLE_RATE as u64 * 2;
const SAMPLE_RATE: u32 = 24_000;
const WAV_HEADER: usize = 44;
const MAX_SPEAKING: Duration = Duration::from_secs(90);

#[derive(Clone)]
pub struct Voice(Arc<Inner>);

struct Inner {
    folder: PathBuf,
    engine: Option<PathBuf>,
    downloading: Mutex<()>,
    stop_download: AtomicBool,
    /// One sentence at a time; the next one waits here.
    speaking: Mutex<()>,
    child: Mutex<Option<Child>>,
    /// Grows with every stop: what was asked for before does not start any more.
    stops: AtomicU64,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Voice {
    pub fn new(folder: PathBuf, engine: Option<PathBuf>) -> Self {
        Voice(Arc::new(Inner {
            folder,
            engine,
            downloading: Mutex::default(),
            stop_download: AtomicBool::default(),
            speaking: Mutex::default(),
            child: Mutex::default(),
            stops: AtomicU64::default(),
        }))
    }

    pub fn status(&self, german: bool) -> Status {
        let pack = pack(german);
        Status {
            engine: self.0.engine.is_some(),
            ready: self.0.engine.is_some() && pack.complete(&self.0.folder),
            bytes: pack.bytes(),
        }
    }

    pub fn download(&self, german: bool, progress: impl FnMut(u64)) -> Result<(), VoiceFailure> {
        self.download_from(SOURCE, &agent(true), pack(german), progress)
    }

    fn download_from(
        &self,
        source: &str,
        agent: &ureq::Agent,
        pack: &Pack,
        mut progress: impl FnMut(u64),
    ) -> Result<(), VoiceFailure> {
        let Ok(_one) = self.0.downloading.try_lock() else {
            return Err(VoiceFailure::Busy);
        };
        self.0.stop_download.store(false, Ordering::Relaxed);
        let mut before = 0;
        for part in pack.parts {
            let target = self.0.folder.join(pack.id).join(part.path);
            if !has(&target, part.bytes) {
                let url = format!("{source}/{}/{}", pack.id, part.path);
                self.fetch(agent, &url, part, &target, |n| progress(before + n))?;
            }
            before += part.bytes;
            progress(before);
        }
        Ok(())
    }

    fn fetch(
        &self,
        agent: &ureq::Agent,
        url: &str,
        part: &Part,
        target: &Path,
        mut progress: impl FnMut(u64),
    ) -> Result<(), VoiceFailure> {
        let unfinished = target.with_extension("part");
        let result = (|| {
            let response = agent.get(url).call().map_err(|_| VoiceFailure::Offline)?;
            if response.status().as_u16() != 200 {
                return Err(VoiceFailure::Offline);
            }
            let folder = target.parent().ok_or(VoiceFailure::Disk)?;
            std::fs::create_dir_all(folder).map_err(|_| VoiceFailure::Disk)?;
            let mut file = File::create(&unfinished).map_err(|_| VoiceFailure::Disk)?;
            // One byte more than expected is enough to notice a wrong file.
            let mut body = response.into_body().into_reader().take(part.bytes + 1);
            let mut hash = Sha256::new();
            let mut buffer = vec![0; 256 * 1024];
            let mut got = 0;
            loop {
                if self.0.stop_download.load(Ordering::Relaxed) {
                    return Err(VoiceFailure::Stopped);
                }
                let n = body.read(&mut buffer).map_err(|_| VoiceFailure::Offline)?;
                if n == 0 {
                    break;
                }
                hash.update(&buffer[..n]);
                file.write_all(&buffer[..n])
                    .map_err(|_| VoiceFailure::Disk)?;
                got += n as u64;
                progress(got.min(part.bytes));
            }
            let sum: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
            if got != part.bytes || sum != part.sha256 {
                return Err(VoiceFailure::Damaged);
            }
            file.sync_all().map_err(|_| VoiceFailure::Disk)?;
            drop(file);
            std::fs::rename(&unfinished, target).map_err(|_| VoiceFailure::Disk)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&unfinished);
        }
        result
    }

    pub fn stop_download(&self) {
        self.0.stop_download.store(true, Ordering::Relaxed);
    }

    /// Frees the disk space of one language.
    pub fn remove(&self, german: bool) -> Result<(), VoiceFailure> {
        let Ok(_one) = self.0.downloading.try_lock() else {
            return Err(VoiceFailure::Busy);
        };
        self.stop();
        let _quiet = locked(&self.0.speaking);
        match std::fs::remove_dir_all(self.0.folder.join(pack(german).id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(VoiceFailure::Disk),
            _ => Ok(()),
        }
    }

    /// Ends the sentence in the making and every one that waits.
    pub fn stop(&self) {
        self.0.stops.fetch_add(1, Ordering::SeqCst);
        if let Some(child) = locked(&self.0.child).as_mut() {
            let _ = child.kill();
        }
    }

    /// To be read before the work moves to another thread, so that no stop is missed.
    pub fn ticket(&self) -> u64 {
        self.0.stops.load(Ordering::SeqCst)
    }

    /// The text as sound: 16 bit samples, mono, 24 kHz.
    pub fn speak(
        &self,
        ticket: u64,
        text: &str,
        voice: &str,
        german: bool,
    ) -> Result<Vec<u8>, VoiceFailure> {
        let pack = pack(german);
        let text = text.trim();
        if text.is_empty() || text.len() > MAX_TEXT || !VOICES.contains(&voice) {
            return Err(VoiceFailure::Failed);
        }
        let _one = locked(&self.0.speaking);
        let engine = self.0.engine.as_ref().ok_or(VoiceFailure::Missing)?;
        if !pack.complete(&self.0.folder) {
            return Err(VoiceFailure::Missing);
        }
        let folder = self.0.folder.join(pack.id);
        let config = folder.join("config.yaml");
        std::fs::write(&config, configured(pack.config, &folder))
            .map_err(|_| VoiceFailure::Disk)?;
        let mut command = Command::new(engine);
        command
            .args(["generate", "--quiet", "--text", "-", "--output-path", "-"])
            .arg("--config")
            .arg(&config)
            .arg("--voice")
            .arg(
                folder
                    .join("embeddings")
                    .join(format!("{voice}.safetensors")),
            );
        self.run(ticket, command, text)
    }

    fn run(&self, ticket: u64, mut command: Command, text: &str) -> Result<Vec<u8>, VoiceFailure> {
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
            command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
        }
        let (stdin, stdout) = {
            // Under the lock, so that a stop sees either the new count or the child.
            let mut running = locked(&self.0.child);
            if self.ticket() != ticket {
                return Err(VoiceFailure::Stopped);
            }
            let mut child = command.spawn().map_err(|_| VoiceFailure::Failed)?;
            let pipes = (child.stdin.take(), child.stdout.take());
            *running = Some(child);
            pipes
        };
        // The app may end or crash meanwhile: Windows then ends the engine too.
        #[cfg(windows)]
        let _job = locked(&self.0.child)
            .as_ref()
            .and_then(crate::mcp::job::Job::holding);
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(text.as_bytes());
        }
        let (send, sound) = std::sync::mpsc::channel();
        if let Some(stdout) = stdout {
            std::thread::spawn(move || {
                let mut wav = Vec::new();
                let _ = stdout
                    .take(MAX_SOUND + WAV_HEADER as u64)
                    .read_to_end(&mut wav);
                let _ = send.send(wav);
            });
        }
        let wav = sound.recv_timeout(MAX_SPEAKING);
        let child = locked(&self.0.child).take();
        let fine = child.is_some_and(|child| ended_well(child, wav.is_ok()));
        if self.ticket() != ticket {
            return Err(VoiceFailure::Stopped);
        }
        match wav {
            Ok(wav) if fine => samples(wav).ok_or(VoiceFailure::Failed),
            _ => Err(VoiceFailure::Failed),
        }
    }
}

/// Its output is closed, so it ends at once; if not, it is ended.
fn ended_well(mut child: Child, finished: bool) -> bool {
    let until = Instant::now() + Duration::from_secs(if finished { 5 } else { 0 });
    while Instant::now() < until {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => std::thread::sleep(Duration::from_millis(5)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    false
}

/// Cuts the header off. It names no length, because the sound was still being
/// made when it was written.
fn samples(mut wav: Vec<u8>) -> Option<Vec<u8>> {
    let mono_16_bit = wav.get(22..24)? == [1, 0] && wav.get(34..36)? == [16, 0];
    let rate = u32::from_le_bytes(wav.get(24..28)?.try_into().ok()?);
    if !wav.starts_with(b"RIFF") || !mono_16_bit || rate != SAMPLE_RATE || wav.len() <= WAV_HEADER {
        return None;
    }
    wav.drain(..WAV_HEADER);
    wav.truncate(wav.len() & !1);
    Some(wav)
}

/// The engine's settings with our files instead of addresses, so that it never
/// goes online.
fn configured(config: &str, folder: &Path) -> String {
    let file = |name: &str| {
        let path = folder.join(name).to_string_lossy().replace('\'', "''");
        format!("'{path}'")
    };
    config
        .replace("MODEL_FILE", &file("model.safetensors"))
        .replace("TOKENIZER_FILE", &file("tokenizer.json"))
}

fn agent(https_only: bool) -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    ureq::Agent::config_builder()
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .https_only(https_only)
        .http_status_as_error(false)
        // Hugging Face sends large files from another host.
        .max_redirects(5)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .build()
        .into()
}

/// Only the copy that came with the app.
pub fn find_engine() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "pocket-tts.exe"
    } else {
        "pocket-tts"
    };
    let exe = std::env::current_exe().ok()?;
    // Cargo puts test programs some folders below the app.
    let folders = if cfg!(test) { usize::MAX } else { 1 };
    exe.ancestors()
        .skip(1)
        .take(folders)
        .map(|folder| folder.join("voice").join(name))
        .find(|exe| exe.is_file())
}

#[cfg(test)]
#[path = "voice_tests.rs"]
mod tests;
