//! Session storage in the OS credential store (Windows Credential Manager,
//! macOS Keychain, Secret Service on Linux). docs/SECURITY_MODEL.md §2: tokens
//! never live in plain files or WebView storage.
//!
//! Windows limits one credential blob to 2560 bytes (stored as UTF-16), and a
//! Supabase session is often larger, so values are split into chunks.

/// Service name under which all entries are stored.
pub const SERVICE: &str = "pet-agent-desktop";
/// UTF-16 code units per chunk; stays below the 1280-unit Windows limit.
pub const CHUNK_UNITS: usize = 1000;
/// Upper bound for one stored value (a session is a few KB).
pub const MAX_VALUE_BYTES: usize = 64 * 1024;
const MAX_KEY_LEN: usize = 128;

/// Minimal key-value view of a credential store, so chunking is testable.
pub trait SecretStore {
    fn get(&self, key: &str) -> Result<Option<String>, String>;
    fn set(&self, key: &str, value: &str) -> Result<(), String>;
    fn delete(&self, key: &str) -> Result<(), String>;
}

/// Keys come from the WebView: allow only a safe, short charset.
pub fn validate_key(key: &str) -> Result<(), String> {
    let ok = !key.is_empty()
        && key.len() <= MAX_KEY_LEN
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if ok {
        Ok(())
    } else {
        Err("invalid key".into())
    }
}

fn count_key(key: &str) -> String {
    format!("{key}.n")
}

fn part_key(key: &str, i: usize) -> String {
    format!("{key}.{i}")
}

/// Splits at char boundaries so that no chunk exceeds `max_units` UTF-16 units.
pub fn split_chunks(value: &str, max_units: usize) -> Vec<String> {
    let mut chunks = Vec::new();
    let mut current = String::new();
    let mut units = 0;
    for c in value.chars() {
        let len = c.len_utf16();
        if units + len > max_units {
            chunks.push(std::mem::take(&mut current));
            units = 0;
        }
        current.push(c);
        units += len;
    }
    if !current.is_empty() || chunks.is_empty() {
        chunks.push(current);
    }
    chunks
}

pub fn read(store: &(impl SecretStore + ?Sized), key: &str) -> Result<Option<String>, String> {
    validate_key(key)?;
    let Some(raw) = store.get(&count_key(key))? else {
        return Ok(None);
    };
    let n: usize = raw.parse().map_err(|_| "corrupt entry".to_string())?;
    let mut out = String::new();
    for i in 0..n {
        match store.get(&part_key(key, i))? {
            Some(part) => out.push_str(&part),
            // Incomplete write: treat as signed out.
            None => return Ok(None),
        }
    }
    Ok(Some(out))
}

pub fn write(store: &(impl SecretStore + ?Sized), key: &str, value: &str) -> Result<(), String> {
    validate_key(key)?;
    if value.len() > MAX_VALUE_BYTES {
        return Err("value too large".into());
    }
    remove(store, key)?;
    let chunks = split_chunks(value, CHUNK_UNITS);
    for (i, chunk) in chunks.iter().enumerate() {
        store.set(&part_key(key, i), chunk)?;
    }
    // The count goes last: a crash before it leaves no readable half value.
    store.set(&count_key(key), &chunks.len().to_string())
}

pub fn remove(store: &(impl SecretStore + ?Sized), key: &str) -> Result<(), String> {
    validate_key(key)?;
    if let Some(raw) = store.get(&count_key(key))? {
        // Delete the count first so a partial delete never reads as a value.
        store.delete(&count_key(key))?;
        let n: usize = raw.parse().unwrap_or(0);
        for i in 0..n {
            store.delete(&part_key(key, i))?;
        }
    }
    Ok(())
}

/// The platform credential store via the `keyring` crate.
pub struct OsStore;

impl SecretStore for OsStore {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
        entry.set_password(value).map_err(|e| e.to_string())
    }

    fn delete(&self, key: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    #[derive(Default)]
    struct MemStore(RefCell<HashMap<String, String>>);

    impl SecretStore for MemStore {
        fn get(&self, key: &str) -> Result<Option<String>, String> {
            Ok(self.0.borrow().get(key).cloned())
        }
        fn set(&self, key: &str, value: &str) -> Result<(), String> {
            assert!(
                value.encode_utf16().count() <= CHUNK_UNITS,
                "chunk too large"
            );
            self.0.borrow_mut().insert(key.into(), value.into());
            Ok(())
        }
        fn delete(&self, key: &str) -> Result<(), String> {
            self.0.borrow_mut().remove(key);
            Ok(())
        }
    }

    #[test]
    fn round_trips_large_values_in_chunks() {
        let store = MemStore::default();
        let value = "x".repeat(4500) + "äöü🐣" + &"y".repeat(1200);
        write(&store, "sb-auth-token", &value).unwrap();
        assert_eq!(
            read(&store, "sb-auth-token").unwrap().as_deref(),
            Some(value.as_str())
        );
        assert!(store.0.borrow().len() > 5);
    }

    #[test]
    fn overwrite_removes_stale_chunks() {
        let store = MemStore::default();
        write(&store, "k", &"a".repeat(3000)).unwrap();
        write(&store, "k", "short").unwrap();
        assert_eq!(read(&store, "k").unwrap().as_deref(), Some("short"));
        assert_eq!(store.0.borrow().len(), 2);
    }

    #[test]
    fn empty_value_and_missing_key() {
        let store = MemStore::default();
        assert_eq!(read(&store, "k").unwrap(), None);
        write(&store, "k", "").unwrap();
        assert_eq!(read(&store, "k").unwrap().as_deref(), Some(""));
        remove(&store, "k").unwrap();
        assert_eq!(read(&store, "k").unwrap(), None);
        assert!(store.0.borrow().is_empty());
    }

    #[test]
    fn missing_chunk_reads_as_signed_out() {
        let store = MemStore::default();
        write(&store, "k", &"a".repeat(2500)).unwrap();
        store.delete("k.1").unwrap();
        assert_eq!(read(&store, "k").unwrap(), None);
    }

    #[test]
    fn rejects_unsafe_keys_and_huge_values() {
        let store = MemStore::default();
        for key in ["", "a/b", "a b", "ä", &"k".repeat(129)] {
            assert!(write(&store, key, "v").is_err(), "{key:?}");
        }
        assert!(write(&store, "k", &"a".repeat(MAX_VALUE_BYTES + 1)).is_err());
    }

    #[test]
    fn split_respects_surrogate_pairs() {
        let chunks = split_chunks(&"🐣".repeat(3), 3);
        assert_eq!(chunks, vec!["🐣", "🐣", "🐣"]);
        assert_eq!(split_chunks("", 10), vec![""]);
    }
}
