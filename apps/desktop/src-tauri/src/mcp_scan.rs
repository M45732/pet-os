//! Finds the MCP servers that other programs on this PC already use (ADR 0035).
//! Reads their settings files, never changes them and starts nothing.

use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::PathBuf;

/// Claude Code keeps more than settings in its file, so this is generous.
const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// The Claude app from the Windows Store has its own folder.
const CLAUDE_PACKAGE: &str = "Claude_pzs8sxrjxfjjc";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Server {
    /// Made from the name and everything that is started. A changed entry is
    /// another server, so an old yes never counts for it.
    pub id: String,
    pub name: String,
    /// The programs whose settings contain it.
    pub sources: Vec<&'static str>,
    pub start: Start,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Start {
    Program(Program),
    /// An address instead of a program; not supported yet.
    Remote,
    /// Needs something that only the other program knows, such as a typed secret.
    Incomplete,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Program {
    pub command: String,
    pub args: Vec<String>,
    /// May hold secrets: only the names are ever shown.
    pub env: BTreeMap<String, String>,
    pub cwd: Option<String>,
}

/// Where to look.
pub struct Places<'a> {
    pub home: Option<PathBuf>,
    pub roaming: Option<PathBuf>,
    pub local: Option<PathBuf>,
    pub var: &'a dyn Fn(&str) -> Option<String>,
}

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

pub fn scan() -> Vec<Server> {
    let folder = |name: &str| var(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    scan_in(&Places {
        home: std::env::home_dir(),
        roaming: folder("APPDATA"),
        local: folder("LOCALAPPDATA"),
        var: &var,
    })
}

pub fn scan_in(places: &Places) -> Vec<Server> {
    let mut found: Vec<Server> = Vec::new();
    for (source, path, key) in files(places) {
        for server in read(places, source, &path, key).unwrap_or_default() {
            match found.iter_mut().find(|s| s.id == server.id) {
                Some(known) if known.sources.contains(&source) => {}
                Some(known) => known.sources.push(source),
                None => found.push(server),
            }
        }
    }
    found
}

/// Program, its settings file and where in it the servers are.
fn files(places: &Places) -> Vec<(&'static str, PathBuf, &'static str)> {
    let mut out = Vec::new();
    let mut add = |source, base: &Option<PathBuf>, path: &str, key| {
        if let Some(base) = base {
            // Joined piece by piece for the separators of this system.
            out.push((
                source,
                path.split('/').fold(base.clone(), |p, s| p.join(s)),
                key,
            ));
        }
    };
    let codex = (places.var)("CODEX_HOME").map(PathBuf::from);
    let codex = codex.or(places.home.as_ref().map(|h| h.join(".codex")));
    add("ChatGPT / Codex", &codex, "config.toml", "mcp_servers");
    let claude = "claude_desktop_config.json";
    add(
        "Claude",
        &places.roaming,
        &format!("Claude/{claude}"),
        "mcpServers",
    );
    add(
        "Claude",
        &places.local,
        &format!("Claude-Data/{CLAUDE_PACKAGE}/{claude}"),
        "mcpServers",
    );
    add(
        "Claude",
        &places.local,
        &format!("Packages/{CLAUDE_PACKAGE}/LocalCache/Roaming/Claude/{claude}"),
        "mcpServers",
    );
    add("Claude Code", &places.home, ".claude.json", "mcpServers");
    add("Cursor", &places.home, ".cursor/mcp.json", "mcpServers");
    add("VS Code", &places.roaming, "Code/User/mcp.json", "servers");
    add(
        "VS Code",
        &places.home,
        ".copilot/mcp-config.json",
        "mcpServers",
    );
    add(
        "Windsurf",
        &places.roaming,
        "devin/mcp_config.json",
        "mcpServers",
    );
    add(
        "Windsurf",
        &places.home,
        ".codeium/windsurf/mcp_config.json",
        "mcpServers",
    );
    out
}

/// `None`: no such file, or nothing in it that can be read.
fn read(places: &Places, source: &'static str, path: &PathBuf, key: &str) -> Option<Vec<Server>> {
    if path.metadata().ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    let text = text.trim_start_matches('\u{feff}');
    let settings: Value = if path.extension().is_some_and(|e| e == "toml") {
        toml::from_str(text).ok()?
    } else {
        serde_json::from_str(text)
            .or_else(|_| serde_json::from_str(&plain_json(text)))
            .ok()?
    };
    let servers = settings.get(key)?.as_object()?;
    Some(
        servers
            .iter()
            // Switched off there: the user does not want it.
            .filter(|(_, entry)| entry["enabled"] != false && entry["disabled"] != true)
            .filter_map(|(name, entry)| server(places, source, name, entry))
            .collect(),
    )
}

fn server(places: &Places, source: &'static str, name: &str, entry: &Value) -> Option<Server> {
    let start = if entry["command"].is_string() {
        match program(places, entry) {
            Some(program) => Start::Program(program),
            None => Start::Incomplete,
        }
    } else if entry["url"].is_string() || entry["serverUrl"].is_string() {
        Start::Remote
    } else {
        return None;
    };
    Some(Server {
        id: fingerprint(name, &start),
        name: name.into(),
        sources: vec![source],
        start,
    })
}

fn program(places: &Places, entry: &Value) -> Option<Program> {
    // Variables from a file that we do not read.
    if entry["envFile"].is_string() {
        return None;
    }
    let args = match &entry["args"] {
        Value::Null => vec![],
        Value::Array(args) => args
            .iter()
            .map(|a| expand(places, a.as_str()?))
            .collect::<Option<_>>()?,
        _ => return None,
    };
    let env = match &entry["env"] {
        Value::Null => BTreeMap::new(),
        Value::Object(env) => env
            .iter()
            .map(|(name, value)| {
                let value = match value {
                    Value::String(s) => expand(places, s)?,
                    Value::Number(_) | Value::Bool(_) => value.to_string(),
                    _ => return None,
                };
                Some((name.clone(), value))
            })
            .collect::<Option<_>>()?,
        _ => return None,
    };
    let cwd = match entry["cwd"].as_str() {
        Some(cwd) => Some(expand(places, cwd)?),
        None => None,
    };
    Some(Program {
        command: expand(places, entry["command"].as_str()?)?,
        args,
        env,
        cwd,
    })
}

/// Fills in `${env:NAME}`, `${NAME}`, `${NAME:-default}` and `${userHome}`.
/// `None` for anything else, such as `${input:key}`.
fn expand(places: &Places, text: &str) -> Option<String> {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("${") {
        out.push_str(&rest[..at]);
        let end = at + rest[at..].find('}')?;
        let name = &rest[at + 2..end];
        out.push_str(&match name {
            "userHome" => places.home.as_ref()?.to_str()?.to_string(),
            "/" | "pathSeparator" => std::path::MAIN_SEPARATOR.to_string(),
            _ => {
                let name = name.strip_prefix("env:").unwrap_or(name);
                let (name, default) = match name.split_once(":-") {
                    Some((name, default)) => (name, Some(default.to_string())),
                    None => (name, None),
                };
                (places.var)(name).or(default)?
            }
        });
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

fn fingerprint(name: &str, start: &Start) -> String {
    let mut hash = Sha256::new();
    // With its length, so that no two different entries read the same.
    let mut add = |text: &str| {
        hash.update((text.len() as u64).to_be_bytes());
        hash.update(text);
    };
    add(name);
    match start {
        Start::Remote => add("remote"),
        Start::Incomplete => add("incomplete"),
        Start::Program(p) => {
            add("program");
            add(&p.command);
            add(&p.args.len().to_string());
            p.args.iter().for_each(|a| add(a));
            for (name, value) in &p.env {
                add(name);
                add(value);
            }
            // `env` has pairs, so a single last value is always the folder.
            if let Some(cwd) = &p.cwd {
                add(cwd);
            }
        }
    }
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Without the comments and trailing commas that VS Code allows.
fn plain_json(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    let mut quoted = false;
    while let Some(c) = chars.next() {
        match c {
            '\\' if quoted => {
                out.push(c);
                out.extend(chars.next());
            }
            '"' => {
                quoted = !quoted;
                out.push(c);
            }
            '/' if !quoted && chars.peek() == Some(&'/') => {
                while chars.next_if(|c| *c != '\n').is_some() {}
            }
            '/' if !quoted && chars.peek() == Some(&'*') => {
                chars.next();
                let mut last = ' ';
                for c in chars.by_ref() {
                    if last == '*' && c == '/' {
                        break;
                    }
                    last = c;
                }
            }
            ']' | '}' if !quoted => {
                let end = out.trim_end().len();
                if out[..end].ends_with(',') {
                    out.truncate(end - 1);
                }
                out.push(c);
            }
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
#[path = "mcp_scan_tests.rs"]
mod tests;
