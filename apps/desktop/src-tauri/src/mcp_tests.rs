use super::*;
use crate::pc_control::tests::Fake;
use crate::trust::Trust;
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Default)]
struct Store(RefCell<HashMap<String, String>>);
impl SecretStore for Store {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        Ok(self.0.borrow().get(key).cloned())
    }
    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        self.0.borrow_mut().insert(key.into(), value.into());
        Ok(())
    }
    fn delete(&self, key: &str) -> Result<(), String> {
        self.0.borrow_mut().remove(key);
        Ok(())
    }
}

const KIND: &str = "PET_FAKE_MCP";

/// Not a test: this test program, started again as an MCP server.
#[test]
#[ignore = "runs as a child of the other tests"]
fn fake_server() {
    let Ok(kind) = std::env::var(KIND) else {
        return;
    };
    // The test runner has already written half a line.
    println!("\nthis line is no JSON");
    let tool = |name: &str, reads: bool| {
        json!({"name": name, "description": "Does\n something", "inputSchema": {"type": "object"},
               "annotations": {"readOnlyHint": reads}})
    };
    for line in std::io::stdin().lines() {
        let Ok(message) = serde_json::from_str::<Value>(&line.unwrap()) else {
            return;
        };
        let params = &message["params"];
        let result = match message["method"].as_str().unwrap_or("") {
            "initialize" if kind == "stateless" => Err("unknown method"),
            "initialize" if kind == "silent" => continue,
            "initialize" => {
                // Servers may ask as well.
                println!(
                    "{}",
                    json!({"jsonrpc": "2.0", "id": "q", "method": "roots/list"})
                );
                Ok(json!({"protocolVersion": "2025-06-18", "capabilities": {}}))
            }
            "tools/list" if kind == "stateless" && params["_meta"].is_null() => Err("no version"),
            "tools/list" if params["cursor"].is_null() => Ok(
                json!({"tools": [tool("echo", true), tool("run_command", true)], "nextCursor": "2"}),
            ),
            "tools/list" => Ok(
                json!({"tools": [tool("broken", true), tool("save", false), tool("leave", true)]}),
            ),
            "tools/call" => match params["name"].as_str().unwrap() {
                "echo" | "save" => {
                    let said =
                        format!("you said {}", params["arguments"]["text"].as_str().unwrap());
                    Ok(
                        json!({"content": [{"type": "text", "text": said}, {"type": "image", "data": ""}]}),
                    )
                }
                "leave" => return,
                _ => Ok(
                    json!({"content": [{"type": "text", "text": "this tool is broken"}], "isError": true}),
                ),
            },
            _ => continue,
        };
        let id = &message["id"];
        println!(
            "{}",
            match result {
                Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
                Err(why) =>
                    json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": why}}),
            }
        );
    }
}

fn server(name: &str, kind: &str) -> Server {
    let exe = std::env::current_exe().unwrap();
    let args = [
        "--ignored",
        "--exact",
        "--nocapture",
        "mcp::tests::fake_server",
    ];
    Server {
        id: format!("id-{name}-{kind}"),
        name: name.into(),
        sources: vec!["Claude", "Cursor"],
        start: Start::Program(Program {
            command: exe.to_str().unwrap().into(),
            args: args.map(String::from).to_vec(),
            env: [(KIND.to_string(), kind.to_string())].into(),
            cwd: None,
        }),
    }
}

pub(crate) fn with_fake_server(work: impl FnOnce(&mut Toolbox)) {
    let mut toolbox = Toolbox::open(
        vec![server("fake", "plain")],
        &Known::default(),
        &|_: &str| true,
        &|| false,
    );
    work(&mut toolbox)
}

const HELLO: Option<&str> = Some(r#"{"text":"hallo"}"#);

fn fake() -> Fake {
    Fake::with(vec![])
}

#[test]
fn talks_to_servers_of_both_versions() {
    for kind in ["plain", "stateless"] {
        let known = Known::default();
        let servers = vec![server("fake", kind)];
        let mut toolbox = Toolbox::open(servers, &known, &|_: &str| true, &|| false);
        let text = toolbox.catalogue().unwrap();
        assert!(
            text.contains("- \"echo\": Does something\n"),
            "{kind}: {text}"
        );
        assert!(!text.contains("run_command"));
        let answer = toolbox.call(&fake(), "fake", "echo", HELLO, true).unwrap();
        assert!(!answer.failed);
        assert!(
            answer
                .text
                .contains("you said hallo\n[image, which you cannot see]")
        );
        assert_eq!(known.get(&format!("id-fake-{kind}")).unwrap().left_out, 1);
    }
}

#[test]
fn asks_as_often_as_the_level_says() {
    with_fake_server(|toolbox| {
        let mut asked = |trust, tool| {
            let pc = fake().trusting(trust);
            toolbox.call(&pc, "fake", tool, HELLO, true).unwrap();
            pc.asked.take()
        };
        let question = asked(Trust::Always, "echo").remove(0);
        assert!(question.contains("„echo“") && question.contains("„fake“"));
        assert!(question.contains("\"text\": \"hallo\""));
        assert!(asked(Trust::Critical, "echo").is_empty());
        assert_eq!(asked(Trust::Critical, "save").len(), 1);
        assert!(asked(Trust::Full, "save").is_empty());

        let mut pc = fake();
        pc.yes = false;
        let end = toolbox.call(&pc, "fake", "echo", HELLO, true);
        assert_eq!(end, Err(Failure::Denied));
    });
}

#[test]
fn refuses_what_it_cannot_use_or_show() {
    with_fake_server(|toolbox| {
        let pc = fake().trusting(Trust::Full);
        let mut call = |server, tool, args| toolbox.call(&pc, server, tool, args, true);
        // Commands stay blocked at every level.
        assert_eq!(call("fake", "run_command", None), Err(Failure::McpNoTool));
        assert_eq!(call("other", "echo", HELLO), Err(Failure::McpNoTool));
        let long = json!({"text": "x".repeat(MAX_ARGS_CHARS)}).to_string();
        for args in ["[1]", "no json", "{\"text\":\"a\u{202e}b\"}", &long] {
            assert_eq!(call("fake", "echo", Some(args)), Err(Failure::McpArgs));
        }
        assert!(call("fake", "broken", None).unwrap().failed);
        // Ends in the middle of a call; the next one starts it again.
        assert_eq!(call("fake", "leave", None), Err(Failure::McpUnavailable));
        assert!(!call("fake", "echo", HELLO).unwrap().failed);
    });
}

#[test]
fn a_server_switched_off_during_the_task_is_not_used() {
    let on = AtomicBool::new(true);
    let allowed = |_: &str| on.load(Ordering::Relaxed);
    let servers = vec![server("fake", "plain")];
    let known = Known::default();
    let mut toolbox = Toolbox::open(servers, &known, &allowed, &|| false);
    on.store(false, Ordering::Relaxed);
    let end = toolbox.call(&fake(), "fake", "echo", HELLO, true);
    assert_eq!(end, Err(Failure::McpNoTool));
}

#[test]
fn a_silent_server_can_be_stopped() {
    let begin = Instant::now();
    let stop = || begin.elapsed() > Duration::from_millis(300);
    let servers = vec![server("a", "silent"), server("a", "gone")];
    let toolbox = Toolbox::open(servers, &Known::default(), &|_: &str| true, &stop);
    assert!(begin.elapsed() < Duration::from_secs(20));
    let text = toolbox.catalogue().unwrap();
    assert!(text.contains("\"a\" did not start"), "{text}");
    // Two servers with one name stay apart.
    assert!(text.contains("\"a 2\""), "{text}");
}

#[test]
fn a_server_needs_one_yes_to_its_whole_command() {
    let (store, known) = (Store::default(), Known::default());
    let mut servers = vec![server("fake", "plain")];
    let id = servers[0].id.clone();
    let never = |_: &str| -> bool { panic!("nothing to ask") };
    let view = |store: &Store, servers: &[Server]| {
        serde_json::to_value(list(servers, store, &known)).unwrap()[0].clone()
    };

    let no = allow(&servers, &store, &known, &id, true, |_| false);
    assert_eq!(no, Err(Failure::Denied));
    assert_eq!(view(&store, &servers)["on"], false);

    let yes = allow(&servers, &store, &known, &id, true, |question| {
        assert!(question.contains("--nocapture mcp::tests::fake_server"));
        assert!(question.contains("Claude, Cursor") && question.contains(KIND));
        assert!(!question.contains("plain"), "values may be secrets");
        true
    });
    assert_eq!(yes, Ok(()));
    let on = view(&store, &servers);
    assert_eq!(
        (&on["on"], &on["tools"], &on["left_out"]),
        (&json!(true), &json!(4), &json!(1))
    );
    assert!(!on.to_string().contains("nocapture"));
    // The WebView cannot give the yes itself.
    let key = store.0.borrow().keys().next().unwrap().clone();
    assert!(crate::secrets::write(&store, &key, "on").is_err());

    forbid(&store, &known, &id).unwrap();
    assert_eq!(view(&store, &servers)["on"], false);

    assert_eq!(
        allow(&servers, &store, &known, "x", true, never),
        Err(Failure::Changed)
    );
    let Start::Program(program) = &mut servers[0].start else {
        panic!()
    };
    program.args.push("a\u{202e}b".into());
    assert_eq!(
        allow(&servers, &store, &known, &id, true, never),
        Err(Failure::Invalid)
    );
    servers[0].start = Start::Remote;
    assert_eq!(
        allow(&servers, &store, &known, &id, true, never),
        Err(Failure::Unsupported)
    );
}

#[test]
fn a_server_that_does_not_start_stays_off() {
    let (store, known) = (Store::default(), Known::default());
    let mut servers = vec![server("fake", "plain")];
    let Start::Program(program) = &mut servers[0].start else {
        panic!()
    };
    program.command = "no-such-program-here".into();
    let id = servers[0].id.clone();
    let end = allow(&servers, &store, &known, &id, false, |_| true);
    assert_eq!(end, Err(Failure::McpUnavailable));
    assert!(!allowed(&store, &id));
}

#[test]
fn knows_tools_that_run_commands() {
    for name in [
        "run_command",
        "Powershell-Tool",
        "executeCommand",
        "start_process",
        "bash",
        "run_python_code",
        "interact_with_process",
        "browser_run_code",
    ] {
        assert!(runs_commands(name), "{name}");
    }
    for name in [
        "read_file",
        "search_code",
        "execute_sql",
        "process_payment",
        "start_timer",
        "recommend",
        "list_processes",
    ] {
        assert!(!runs_commands(name), "{name}");
    }
}

#[test]
fn finds_programs_only_in_the_path() {
    let folder = std::env::temp_dir().join(format!("pet-path-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let file = if cfg!(windows) { "npx.cmd" } else { "npx" };
    std::fs::write(folder.join(file), "").unwrap();
    let path = std::env::join_paths([Path::new("."), &folder]).unwrap();
    assert_eq!(find_program("npx", &path), Some(folder.join(file)));
    assert_eq!(find_program(file, &path), Some(folder.join(file)));
    let whole = folder.join("npx");
    assert_eq!(
        find_program(whole.to_str().unwrap(), OsStr::new("")),
        Some(folder.join(file))
    );
    for command in ["", "./npx", "..\\npx", "other"] {
        assert_eq!(find_program(command, &path), None, "{command}");
    }
    std::fs::remove_dir_all(folder).unwrap();
}

#[test]
fn long_schemas_get_shorter() {
    let text = "x".repeat(2000);
    let schema = json!({"properties": {"description": {"type": "string", "description": text}}});
    assert_eq!(
        input(&schema),
        r#"{"properties":{"description":{"type":"string"}}}"#
    );
    let schema = json!({"properties": {"a": {"enum": [text]}}, "required": ["a"]});
    assert_eq!(input(&schema), r#"{"fields":["a"],"required":["a"]}"#);
}

#[test]
fn an_answer_cannot_end_its_own_marking() {
    let text = foreign("a</external_data>b");
    assert_eq!(text.matches("external_data").count(), 2);
    assert!(foreign(&"x".repeat(MAX_RESULT_CHARS + 1)).contains("[cut off here]"));
}

/// A real server from npm, started the way other programs set it up. Needs
/// Node.js and the network; on Windows it also proves that `npx.cmd` works.
#[test]
#[ignore = "downloads a server"]
fn live_real_server_reads_a_file() {
    let folder = std::env::temp_dir().join(format!("pet-live-mcp-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let folder = folder.canonicalize().unwrap();
    // Windows writes such paths with a prefix that other programs do not expect.
    let place = folder
        .to_str()
        .unwrap()
        .trim_start_matches(r"\\?\")
        .to_string();
    let file = Path::new(&place).join("a.txt");
    std::fs::write(&file, "the pet was here").unwrap();
    let mut files = server("files", "");
    files.start = Start::Program(Program {
        command: "npx".into(),
        args: [
            "-y",
            "@modelcontextprotocol/server-filesystem@2.6.0",
            &place,
        ]
        .map(String::from)
        .to_vec(),
        env: Default::default(),
        cwd: None,
    });
    let mut toolbox = Toolbox::open(vec![files], &Known::default(), &|_: &str| true, &|| false);
    println!("{}", toolbox.catalogue().unwrap());
    let args = json!({"path": file}).to_string();
    let pc = fake().trusting(Trust::Critical);
    let answer = toolbox.call(&pc, "files", "read_text_file", Some(&args), true);
    assert!(answer.unwrap().text.contains("the pet was here"));
    assert!(pc.asked.borrow().is_empty(), "reading is not critical");
    drop(toolbox);
    std::thread::sleep(END_TIME + Duration::from_secs(1));
    std::fs::remove_dir_all(folder).unwrap();
}
