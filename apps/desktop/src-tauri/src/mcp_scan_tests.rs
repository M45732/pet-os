use super::*;
use std::path::Path;

/// A home folder that is deleted at the end.
struct Home(PathBuf);
impl Home {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("pet-mcp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        Home(path)
    }
    fn write(&self, path: &str, text: &str) {
        let path = self.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    fn scan(&self) -> Vec<Server> {
        scan_in(&Places {
            home: Some(self.0.clone()),
            roaming: Some(self.0.join("roaming")),
            local: Some(self.0.join("local")),
            var: &|name| (name == "TOKEN").then(|| "s3cret".into()),
        })
    }
}
impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn started(server: &Server) -> &Program {
    match &server.start {
        Start::Program(p) => p,
        other => panic!("{other:?}"),
    }
}

#[test]
fn reads_the_settings_of_every_program() {
    let home = Home::new("all");
    let entry = |name: &str| format!(r#"{{"mcpServers":{{"{name}":{{"command":"npx"}}}}}}"#);
    home.write(".codex/config.toml", "[mcp_servers.codex]\ncommand = \"npx\"\nargs = [\"-y\", \"x\"]\n[mcp_servers.codex.env]\nA = \"1\"\n");
    home.write(
        "roaming/Claude/claude_desktop_config.json",
        &entry("claude"),
    );
    home.write(
        &format!("local/Claude-Data/{CLAUDE_PACKAGE}/claude_desktop_config.json"),
        &entry("store"),
    );
    home.write(".claude.json", &entry("code"));
    home.write(".cursor/mcp.json", &entry("cursor"));
    home.write("roaming/Code/User/mcp.json", "\u{feff}{ // comment\n \"servers\": {\"vs\": {\"command\": \"npx\", \"args\": [\"http://a\", \"/*b*/\",],},}, /* end */ }");
    home.write(".codeium/windsurf/mcp_config.json", &entry("surf"));
    home.write(".copilot/mcp-config.json", "not json");
    let found = home.scan();
    let names: Vec<&str> = found.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(
        names,
        ["codex", "claude", "store", "code", "cursor", "vs", "surf"]
    );
    let codex = started(&found[0]);
    assert_eq!((codex.args.len(), codex.env["A"].as_str()), (2, "1"));
    assert_eq!(started(&found[5]).args, ["http://a", "/*b*/"]);
    assert!(Home(Path::new("/does/not/exist").into()).scan().is_empty());
}

#[test]
fn the_same_server_in_two_programs_is_one() {
    let home = Home::new("same");
    let text = r#"{"mcpServers":{"files":{"command":"npx","args":["a"]}}}"#;
    home.write(".cursor/mcp.json", text);
    home.write("roaming/Claude/claude_desktop_config.json", text);
    home.write(
        ".claude.json",
        r#"{"mcpServers":{"files":{"command":"npx","args":["b"]}}}"#,
    );
    let found = home.scan();
    assert_eq!(found.len(), 2);
    assert_eq!(found[0].sources, ["Claude", "Cursor"]);
}

#[test]
fn any_change_makes_another_server() {
    let ids: std::collections::HashSet<String> = [
        r#"{"command":"a"}"#,
        r#"{"command":"b"}"#,
        r#"{"command":"a","args":["x","y"]}"#,
        r#"{"command":"a","args":["xy"]}"#,
        r#"{"command":"a","args":["x"],"cwd":"y"}"#,
        r#"{"command":"a","env":{"x":"y"}}"#,
        r#"{"command":"a","env":{"x":"z"}}"#,
        r#"{"command":"a","cwd":"y"}"#,
    ]
    .iter()
    .map(|entry| {
        let home = Home::new("ids");
        home.write(
            ".cursor/mcp.json",
            &format!(r#"{{"mcpServers":{{"s":{entry}}}}}"#),
        );
        home.scan().remove(0).id
    })
    .collect();
    assert_eq!(ids.len(), 8);
}

#[test]
fn fills_in_variables_and_names_what_cannot_start() {
    let home = Home::new("vars");
    home.write(
        ".cursor/mcp.json",
        r#"{"mcpServers":{
            "a":{"command":"x","args":["${env:TOKEN}-${TOKEN}","${NONE:-d}"],"env":{"H":"${userHome}","N":1}},
            "b":{"command":"x","env":{"KEY":"${input:key}"}},
            "c":{"url":"https://example.com/mcp"},
            "d":{"command":"x","envFile":".env"},
            "e":{"command":"x","disabled":true},
            "f":{"command":"x","enabled":false},
            "g":{"command":"x","args":"no list"},
            "h":"nonsense"
        }}"#,
    );
    let found = home.scan();
    let a = started(&found[0]);
    assert_eq!(a.args, ["s3cret-s3cret", "d"]);
    assert_eq!(a.env["H"], home.0.to_str().unwrap());
    assert_eq!(a.env["N"], "1");
    let rest: Vec<_> = found[1..]
        .iter()
        .map(|s| (s.name.as_str(), &s.start))
        .collect();
    assert_eq!(
        rest,
        [
            ("b", &Start::Incomplete),
            ("c", &Start::Remote),
            ("d", &Start::Incomplete),
            ("g", &Start::Incomplete)
        ]
    );
}
