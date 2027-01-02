use super::*;
use std::net::TcpListener;

/// A folder of its own for each test, gone at the end.
struct Folder(PathBuf);
impl Folder {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("pet-voice-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        Folder(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn sum(bytes: &[u8]) -> &'static str {
    let hex: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    hex.leak()
}

/// Answers every request with the same bytes.
fn server(body: &'static [u8], requests: usize) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming().take(requests) {
            let mut stream = stream.unwrap();
            let _ = stream.read(&mut [0; 4096]);
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(body);
        }
    });
    address
}

fn tiny(parts: Vec<Part>) -> Pack {
    Pack {
        id: "tiny",
        config: "",
        parts: parts.leak(),
    }
}

#[test]
fn a_download_keeps_only_the_files_we_know() {
    let folder = Folder::new("download");
    let voice = Voice::new(folder.0.clone(), None);
    let body = b"a model";
    let pack = tiny(vec![
        part("model.bin", 7, sum(body)),
        part("sub/voice.bin", 7, sum(body)),
    ]);
    let mut seen = Vec::new();
    let source = server(body, 2);
    voice
        .download_from(&source, &agent(false), &pack, |n| seen.push(n))
        .unwrap();
    assert!(pack.complete(&folder.0));
    assert_eq!(seen.last(), Some(&14));
    assert!(seen.is_sorted());
    // Nothing is loaded twice: the server is gone.
    voice
        .download_from(&source, &agent(false), &pack, |_| ())
        .unwrap();

    for (size, hash) in [(7, sum(b"other")), (6, sum(b"a mode")), (8, sum(body))] {
        let wrong = tiny(vec![part("wrong.bin", size, hash)]);
        let result = voice.download_from(&server(body, 1), &agent(false), &wrong, |_| ());
        assert_eq!(result, Err(VoiceFailure::Damaged));
    }
    let left: Vec<_> = std::fs::read_dir(folder.0.join("tiny"))
        .unwrap()
        .map(|f| f.unwrap().file_name())
        .collect();
    assert_eq!(left.len(), 2, "{left:?}");
}

#[test]
fn a_download_can_be_stopped_and_needs_https() {
    let folder = Folder::new("stopped");
    let voice = Voice::new(folder.0.clone(), None);
    let body = vec![7u8; 4_000_000].leak();
    let pack = tiny(vec![part("model.bin", 4_000_000, sum(body))]);
    let other = voice.clone();
    let result = voice.download_from(&server(body, 1), &agent(false), &pack, |_| {
        other.stop_download()
    });
    assert_eq!(result, Err(VoiceFailure::Stopped));
    assert!(!pack.complete(&folder.0));
    let result = voice.download_from(&server(body, 1), &agent(true), &pack, |_| ());
    assert_eq!(result, Err(VoiceFailure::Offline));
}

#[test]
fn nothing_speaks_without_engine_or_files() {
    let folder = Folder::new("missing");
    let voice = Voice::new(folder.0.clone(), None);
    assert!(!voice.status(true).ready);
    for (text, name, failure) in [
        ("Hallo", "estelle", VoiceFailure::Missing),
        ("Hallo", "../estelle", VoiceFailure::Failed),
        (" ", "estelle", VoiceFailure::Failed),
    ] {
        assert_eq!(
            voice.speak(voice.ticket(), text, name, true),
            Err(failure),
            "{text} {name}"
        );
    }
}

#[test]
fn packs_hold_every_voice_and_the_engine_stays_offline() {
    for pack in [&GERMAN, &ENGLISH] {
        for voice in VOICES {
            let path = format!("embeddings/{voice}.safetensors");
            assert!(pack.parts.iter().any(|p| p.path == path));
        }
        let config = configured(pack.config, Path::new("/home/it's me/voice"));
        assert!(config.contains("weights_path: '/home/it''s me/voice"));
        assert!(config.contains("tokenizer_path: '/home/it''s me/voice"));
        for address in ["hf:", "http:", "https:", "MODEL_FILE", "TOKENIZER_FILE"] {
            assert!(!config.contains(address), "{address}");
        }
    }
}

fn wav(rate: u32, sound: &[u8]) -> Vec<u8> {
    let mut wav = b"RIFF\xff\xff\xff\x7fWAVEfmt \x10\0\0\0\x01\0\x01\0".to_vec();
    wav.extend(rate.to_le_bytes());
    wav.extend((rate * 2).to_le_bytes());
    wav.extend(b"\x02\0\x10\0data\xff\xff\xff\x7f");
    wav.extend(sound);
    wav
}

#[test]
fn only_the_expected_sound_is_taken() {
    assert_eq!(
        samples(wav(24_000, &[1, 2, 3, 4, 5])),
        Some(vec![1, 2, 3, 4])
    );
    assert_eq!(samples(wav(44_100, &[1, 2])), None);
    assert_eq!(samples(wav(24_000, &[])), None);
    assert_eq!(samples(b"RIFF".to_vec()), None);
}

#[cfg(unix)]
#[test]
fn a_sentence_goes_in_and_sound_comes_out() {
    let folder = Folder::new("run");
    let voice = Voice::new(folder.0.clone(), None);
    let head = folder.0.join("head");
    std::fs::write(&head, wav(24_000, &[])).unwrap();
    let shell = |script: &str| {
        let mut command = Command::new("sh");
        command.args(["-c", script, "sh"]).arg(&head);
        command
    };
    let run = |script: &str| voice.run(voice.ticket(), shell(script), "Hallo!");
    assert_eq!(run("cat \"$1\" -"), Ok(b"Hallo!".to_vec()));
    assert_eq!(run("cat \"$1\" -; exit 1"), Err(VoiceFailure::Failed));
    assert_eq!(run("echo no sound"), Err(VoiceFailure::Failed));

    // A stop ends the running sentence and those that were asked for before it.
    let (ticket, other) = (voice.ticket(), voice.clone());
    let began = Instant::now();
    let stopper = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        other.stop();
    });
    let result = voice.run(ticket, shell("exec sleep 30"), "Hallo!");
    assert_eq!(result, Err(VoiceFailure::Stopped));
    assert!(began.elapsed() < Duration::from_secs(5));
    stopper.join().unwrap();
    let result = voice.run(ticket, shell("cat \"$1\" -"), "Hallo!");
    assert_eq!(result, Err(VoiceFailure::Stopped));
}

/// The real engine and the real files (CI, Windows). `PET_VOICE_FOLDER` keeps
/// the download between runs.
#[test]
#[ignore = "needs the engine in voice/ and loads 242 MB"]
fn live_voice_speaks_german() {
    let folder = std::env::var_os("PET_VOICE_FOLDER")
        .map(PathBuf::from)
        .expect("PET_VOICE_FOLDER");
    let engine = find_engine().expect("the engine");
    let voice = Voice::new(folder, Some(engine));
    voice.download(true, |_| ()).unwrap();
    assert!(voice.status(true).ready);
    for name in VOICES {
        let began = Instant::now();
        let text = "Hallo, schön, dass du da bist! Wollen wir zusammen spielen?";
        let sound = voice.speak(voice.ticket(), text, name, true).unwrap();
        let seconds = sound.len() as f32 / 2.0 / SAMPLE_RATE as f32;
        println!("{name}: {seconds:.1} s of sound in {:?}", began.elapsed());
        assert!((2.0..12.0).contains(&seconds), "{seconds}");
        let loud = sound
            .chunks_exact(2)
            .any(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs() > 3_000);
        assert!(loud, "{name} is silent");
    }
    // A stop also ends the real engine.
    let other = voice.clone();
    let ticket = voice.ticket();
    let stopper = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        other.stop();
    });
    let long = "Das ist ein langer Satz, der gar nicht mehr aufhören will. ".repeat(10);
    assert_eq!(
        voice.speak(ticket, &long, "estelle", true),
        Err(VoiceFailure::Stopped)
    );
    stopper.join().unwrap();
}
