//! How much the pet may do without asking (ADR 0032). The level lives in Rust,
//! in the OS credential store: the WebView can show it and make it stricter,
//! but a looser level needs a yes in the native dialog.
//!
//! The lists below decide what is critical. They know German and English words
//! only and are a help, not a guarantee. What is refused in `pc_control.rs`
//! (terminals, password fields) is refused at every level.

use crate::pc_control::{Failure, Window};
use crate::secrets::SecretStore;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};

/// `secrets::validate_key` refuses the colon, so no version of the WebView's
/// `secret_*` commands could ever write or read this entry.
const KEY: &str = "pc-control:trust";

/// From strict to loose.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Trust {
    /// Ask before every step.
    #[default]
    Always,
    /// Ask before critical steps only.
    Critical,
    /// Never ask.
    Full,
}

impl Trust {
    pub fn asks(self, critical: bool) -> bool {
        match self {
            Trust::Always => true,
            Trust::Critical => critical,
            Trust::Full => false,
        }
    }

    fn word(self) -> &'static str {
        match self {
            Trust::Always => "always",
            Trust::Critical => "critical",
            Trust::Full => "full",
        }
    }
}

/// The current level, shared with running tasks, so a stricter level counts
/// from the next step on.
#[derive(Clone, Default)]
pub struct Level(Arc<Mutex<Trust>>);

impl Level {
    /// Missing or unreadable means the strictest level.
    pub fn load(store: &impl SecretStore) -> Self {
        let saved = store.get(KEY).ok().flatten();
        let all = [Trust::Critical, Trust::Full];
        let level = all.into_iter().find(|t| saved.as_deref() == Some(t.word()));
        Level(Arc::new(Mutex::new(level.unwrap_or_default())))
    }

    pub fn get(&self) -> Trust {
        self.0.lock().map(|t| *t).unwrap_or_default()
    }

    /// Changes the level; `confirm` is the native question.
    pub fn change(
        &self,
        store: &impl SecretStore,
        wanted: Trust,
        german: bool,
        confirm: impl FnOnce(&str) -> bool,
    ) -> Result<Trust, Failure> {
        let before = self.get();
        if wanted > before && !confirm(question(wanted, german)) {
            return Err(Failure::Denied);
        }
        let mut level = self.0.lock().map_err(|_| Failure::Failed)?;
        // Changed meanwhile: what was asked, or not asked, no longer fits.
        if wanted > *level && *level != before {
            return Err(Failure::Changed);
        }
        // A stricter level counts now, even if it cannot be saved.
        if wanted < *level {
            *level = wanted;
        }
        if store.set(KEY, wanted.word()).is_err() {
            // A looser level left behind would be back after a restart; no
            // entry means the strictest.
            if *level == wanted {
                let _ = store.delete(KEY);
            }
            return Err(Failure::Failed);
        }
        *level = wanted;
        Ok(wanted)
    }
}

fn question(wanted: Trust, german: bool) -> &'static str {
    match (wanted, german) {
        (Trust::Full, true) => {
            "Darf dein Pet ab jetzt alles ohne Nachfrage tun?\n\nDas gilt auch für Löschen, Senden und Kaufen und für alles, was ChatGPT vorschlägt, auch mit MCP-Servern. Texte in Fenstern oder Webseiten könnten ChatGPT in die Irre führen.\n\nGesperrt bleiben Terminals und Passwortfelder. Du kannst das jederzeit zurückstellen."
        }
        (Trust::Full, false) => {
            "May your pet do everything without asking from now on?\n\nThis includes deleting, sending and buying and everything ChatGPT suggests, also with MCP servers. Text in windows or web pages could mislead ChatGPT.\n\nTerminals and password fields stay blocked. You can change this back at any time."
        }
        (_, true) => {
            "Soll dein Pet ab jetzt nur noch bei kritischen Schritten fragen?\n\nOhne Nachfrage öffnet es Programme, klickt, schreibt in leere Felder und macht Screenshots. Mit ChatGPT schickt es auch Bilder von Fenstern ohne Nachfrage an OpenAI.\n\nEs fragt weiter vor allem, was es als Löschen, Senden, Kaufen oder Zustimmen erkennt, vor dem Ersetzen von Text, bei Fenstern mit Bank oder Passwörtern im Namen und vor Werkzeugen von MCP-Servern, die nicht nur lesen."
        }
        (_, false) => {
            "Should your pet only ask before critical steps from now on?\n\nWithout asking it opens programs, clicks, writes into empty fields and takes screenshots. With ChatGPT it also sends pictures of windows to OpenAI without asking.\n\nIt still asks before everything it recognises as deleting, sending, buying or accepting, before replacing text, for windows with bank or password in their name, and before tools of MCP servers that do more than read."
        }
    }
}

/// Parts of button names that change, send, buy or agree to something.
const CRITICAL_PARTS: &[&str] = &[
    // delete, overwrite, lose
    "lösch",
    "delete",
    "entfern",
    "remove",
    "erase",
    "leeren",
    "verwerf",
    "discard",
    "ersetz",
    "replace",
    "überschreib",
    "overwrite",
    "zurücksetz",
    "formatier",
    "nicht speichern",
    "don't save",
    "don’t save",
    // send, publish
    "senden",
    "schick",
    "submit",
    "publish",
    "veröffentlich",
    "teilen",
    // buy, pay
    "kauf",
    "purchase",
    "bestell",
    "checkout",
    "zahl",
    "payment",
    "überweis",
    "transfer",
    "donate",
    "abonnier",
    "subscribe",
    "kündig",
    // agree, change the PC
    "akzeptier",
    "accept",
    "zustimm",
    "erlaub",
    "zulassen",
    "bestätig",
    "confirm",
    "install",
    "abmeld",
    "sign out",
    "log out",
    "herunterfahren",
    "shut down",
    "neu starten",
    "restart",
    "ausführen",
];
/// The same as whole words; as parts they would hit harmless names.
const CRITICAL_WORDS: &[&str] = &[
    "send", "post", "share", "reply", "buy", "pay", "order", "agree", "allow", "grant", "reset",
    "run", "clear", "empty", "format", "spenden",
];
/// Answers that say nothing about the question they belong to.
const BARE_ANSWERS: &[&str] = &["ok", "ja", "yes"];

/// Parts of window titles and program names where every step is critical.
const SENSITIVE_PARTS: &[&str] = &[
    "bank",
    "paypal",
    "wallet",
    "checkout",
    "kasse",
    "passwor",
    "passwör",
    "kennw",
    "keepass",
    "bitwarden",
    "lastpass",
    "elster",
];
/// Programs that change the PC itself.
const SYSTEM_APPS: &[&str] = &["systemsettings", "taskmgr", "msiexec", "control"];
/// Dragging in these programs draws; elsewhere it may move or change things.
const DRAWING_APPS: &[&str] = &[
    "mspaint",
    "paintdotnet",
    "krita",
    "photoshop",
    "clipstudiopaint",
    "inkscape",
    "mspaint3d",
];

fn has_part(text: &str, parts: &[&str]) -> bool {
    parts.iter().any(|p| text.contains(p))
}

/// Pressing a control with this name needs a question at the middle level.
pub fn critical_label(label: &str) -> bool {
    let label = label.to_lowercase();
    has_part(&label, CRITICAL_PARTS)
        || BARE_ANSWERS.contains(&label.trim())
        || label
            .split(|c: char| !c.is_alphanumeric())
            .any(|word| CRITICAL_WORDS.contains(&word))
}

/// The words of a tool name such as `deleteFile`, `delete_file` or `delete-file`.
pub fn words(name: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut small = false;
    for c in name.chars() {
        if !c.is_alphanumeric() || (small && c.is_uppercase()) {
            out.push(String::new());
        }
        if c.is_alphanumeric() {
            out.last_mut().unwrap().extend(c.to_lowercase());
        }
        small = c.is_lowercase() || c.is_numeric();
    }
    out.retain(|w| !w.is_empty());
    out
}

/// Using this tool of an MCP server needs a question at the middle level (ADR
/// 0035): everything that the server does not call reading only.
pub fn critical_tool(server: &str, tool: &str, reads: bool) -> bool {
    !reads
        || critical_label(&words(tool).join(" "))
        || has_part(&server.to_lowercase(), SENSITIVE_PARTS)
        || has_part(&tool.to_lowercase(), SENSITIVE_PARTS)
}

/// Opening this Start menu entry may change the PC.
pub fn critical_app(name: &str) -> bool {
    has_part(&name.to_lowercase(), &["install", "setup"])
}

/// Every step in this window needs a question at the middle level.
pub fn sensitive(window: &Window) -> bool {
    has_part(&window.title.to_lowercase(), SENSITIVE_PARTS)
        || has_part(&window.process, SENSITIVE_PARTS)
        || has_part(&window.process, &["install", "setup"])
        || SYSTEM_APPS.contains(&window.process.as_str())
}

pub fn draws(window: &Window) -> bool {
    DRAWING_APPS.contains(&window.process.as_str()) || window.process.starts_with("gimp")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    #[derive(Default)]
    struct Store(RefCell<HashMap<String, String>>, bool);
    impl SecretStore for Store {
        fn get(&self, key: &str) -> Result<Option<String>, String> {
            Ok(self.0.borrow().get(key).cloned())
        }
        fn set(&self, key: &str, value: &str) -> Result<(), String> {
            if self.1 {
                return Err("locked".into());
            }
            self.0.borrow_mut().insert(key.into(), value.into());
            Ok(())
        }
        fn delete(&self, key: &str) -> Result<(), String> {
            self.0.borrow_mut().remove(key);
            Ok(())
        }
    }

    #[test]
    fn only_a_looser_level_needs_a_yes() {
        let store = Store::default();
        let level = Level::load(&store);
        assert_eq!(level.get(), Trust::Always);
        assert_eq!(
            level.change(&store, Trust::Full, true, |_| false),
            Err(Failure::Denied)
        );
        assert_eq!(level.get(), Trust::Always);
        for wanted in [Trust::Critical, Trust::Full] {
            assert_eq!(level.change(&store, wanted, true, |_| true), Ok(wanted));
            assert_eq!(Level::load(&store).get(), wanted);
        }
        let never = |_: &str| -> bool { panic!("stricter needs no question") };
        for wanted in [Trust::Critical, Trust::Always] {
            assert_eq!(level.change(&store, wanted, true, never), Ok(wanted));
            assert_eq!(Level::load(&store).get(), wanted);
        }
    }

    #[test]
    fn a_level_made_stricter_meanwhile_stays() {
        let store = Store::default();
        let level = Level(Arc::new(Mutex::new(Trust::Critical)));
        let late_yes = level.change(&store, Trust::Full, true, |_| {
            let stricter = level.change(&store, Trust::Always, true, |_| false);
            stricter == Ok(Trust::Always)
        });
        assert_eq!(late_yes, Err(Failure::Changed));
        assert_eq!(level.get(), Trust::Always);
        assert_eq!(Level::load(&store).get(), Trust::Always);
    }

    #[test]
    fn ignores_what_the_webview_could_have_stored() {
        use crate::secrets;
        let store = Store::default();
        assert!(secrets::write(&store, KEY, "full").is_err());
        // Older versions let the WebView write any valid key.
        secrets::write(&store, "pc-control.trust", "full").unwrap();
        assert_eq!(Level::load(&store).get(), Trust::Always);
    }

    #[test]
    fn an_unsaved_level_never_loosens() {
        let locked = Store(RefCell::default(), true);
        let level = Level(Arc::new(Mutex::new(Trust::Critical)));
        assert!(level.change(&locked, Trust::Full, true, |_| true).is_err());
        assert_eq!(level.get(), Trust::Critical);
        assert!(
            level
                .change(&locked, Trust::Always, true, |_| true)
                .is_err()
        );
        assert_eq!(level.get(), Trust::Always);
    }

    #[test]
    fn an_unsaved_stricter_level_does_not_bring_the_old_one_back() {
        let mut store = Store::default();
        let level = Level::load(&store);
        level.change(&store, Trust::Full, true, |_| true).unwrap();
        store.1 = true;
        for wanted in [Trust::Critical, Trust::Always] {
            assert!(level.change(&store, wanted, true, |_| false).is_err());
            assert_eq!(level.get(), wanted);
            assert_eq!(Level::load(&store).get(), Trust::Always);
        }
    }

    #[test]
    fn recognises_critical_buttons_and_windows() {
        for label in [
            "Alles löschen",
            "Absenden",
            "Send",
            "Jetzt kaufen",
            "Kostenpflichtig bestellen",
            "Pay now",
            "Deinstallieren",
            "Ich stimme zu, akzeptieren",
            "OK",
            "Nicht speichern",
        ] {
            assert!(critical_label(label), "{label}");
        }
        for label in ["Sieben", "Speichern", "Suche", "Play", "Postfach", "Neu"] {
            assert!(!critical_label(label), "{label}");
        }
        let window = |process: &str, title: &str| Window {
            hwnd: 1,
            title: title.into(),
            process: process.into(),
        };
        assert!(sensitive(&window("chrome", "Volksbank - Google Chrome")));
        assert!(sensitive(&window("systemsettings", "Einstellungen")));
        assert!(!sensitive(&window("mspaint", "Unbenannt - Paint")));
        assert!(critical_tool("files", "write_file", false));
        assert!(critical_tool("mail", "sendMail", true));
        assert!(critical_tool("1Password", "list_items", true));
        assert!(!critical_tool("files", "read_file", true));
        assert_eq!(
            words("getURL-of_File2Go"),
            ["get", "url", "of", "file2", "go"]
        );
        assert!(critical_app("Uninstall Spotify") && !critical_app("Spotify"));
    }
}
