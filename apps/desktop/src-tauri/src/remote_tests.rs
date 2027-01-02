use super::*;
use crate::pc_control::tests::{Fake, window};
use crate::trust::Trust;
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::AtomicUsize;

const ME: &str = "0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11";
const PHONE: &str = "2b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11";
const OTHER: &str = "1b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11";

const FAST: Pace = Pace {
    beat: Duration::from_millis(20),
    gap: Duration::from_millis(1),
    lost: Duration::from_millis(100),
    retry: Duration::from_millis(1),
};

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
        if self.1 {
            return Err("locked".into());
        }
        self.0.borrow_mut().remove(key);
        Ok(())
    }
}

/// Answers every report through `reply` and remembers all of them.
struct Web<F> {
    command: Mutex<Option<Command>>,
    reports: Mutex<Vec<Value>>,
    claims: AtomicUsize,
    reply: F,
}

impl<F: Fn(&Value) -> Result<Reply, Trouble> + Sync> Web<F> {
    fn new(reply: F) -> Self {
        Web {
            command: Mutex::new(Some(command(json!([{"type": "open", "app": "Word"}])))),
            reports: Mutex::default(),
            claims: AtomicUsize::new(0),
            reply,
        }
    }
    fn last(&self) -> Value {
        held(&self.reports).last().cloned().unwrap()
    }
}

impl<F: Fn(&Value) -> Result<Reply, Trouble> + Sync> Server for Web<F> {
    fn claim(&self) -> Result<Option<Command>, Trouble> {
        self.claims.fetch_add(1, Ordering::Relaxed);
        Ok(held(&self.command).take())
    }
    fn report(&self, id: &str, report: &Value) -> Result<Reply, Trouble> {
        assert_eq!(id, ME);
        held(&self.reports).push(report.clone());
        (self.reply)(report)
    }
}

fn command(plan: Value) -> Command {
    serde_json::from_value(json!({"id": ME, "browser": PHONE, "text": "öffne paint", "plan": plan}))
        .unwrap()
}

fn fine(_: &Value) -> Result<Reply, Trouble> {
    Ok(Reply::default())
}

fn keys(device: &str) -> Keys {
    Keys {
        access: "session".into(),
        device: format!("{device}.secret"),
    }
}

/// Runs a plan on a fake PC through the whole path to the last report.
fn go(pc: Fake, plan: Value, web: &impl Server) -> Fake {
    let stop = AtomicBool::new(false);
    let pc = RefCell::new(Some(pc));
    follow(web, &command(plan), &stop, FAST, |command, line| {
        let from_web = FromWeb {
            pc: pc.take().unwrap(),
            line,
        };
        let steps = command.plan().unwrap().unwrap();
        let end = run_plan(&from_web, &mut None, &steps, true, line);
        pc.replace(Some(from_web.pc));
        end
    });
    pc.into_inner().unwrap()
}

#[test]
fn questions_go_to_the_browser_and_only_its_yes_counts() {
    for yes in [true, false] {
        let web = Web::new(move |report: &Value| {
            Ok(Reply {
                stop: false,
                answer: report["question"]["id"].is_string().then_some(yes),
            })
        });
        let pc = go(
            Fake::with(vec![]),
            json!([{"type": "open", "app": "Word"}]),
            &web,
        );
        assert!(pc.asked.borrow().is_empty(), "nothing asked on the PC");
        let asked = held(&web.reports)
            .iter()
            .find_map(|r| r["question"]["text"].as_str().map(str::to_string));
        assert!(asked.unwrap().contains("Word"));
        let last = web.last();
        assert!(last["question"].is_null());
        if yes {
            assert_eq!(last["status"], "completed");
            assert_eq!(
                last["steps"],
                json!([{"action": {"type": "open", "app": "Word"},
                        "state": {"kind": "done", "outcome": "opened"}}])
            );
        } else {
            assert_eq!(
                (&last["status"], &last["failure"]),
                (&json!("failed"), &json!("denied"))
            );
        }
    }
}

#[test]
fn full_trust_asks_nothing_and_the_first_failure_ends_the_plan() {
    let web = Web::new(fine);
    let plan = json!([{"type": "open", "app": "Word"}, {"type": "open", "app": "Gibt es nicht"},
                      {"type": "open", "app": "Word"}]);
    go(Fake::with(vec![]).trusting(Trust::Full), plan, &web);
    assert!(held(&web.reports).iter().all(|r| r["question"].is_null()));
    let last = web.last();
    assert_eq!(last["failure"], "app_not_installed");
    assert_eq!(last["steps"].as_array().unwrap().len(), 2);
}

#[test]
fn stop_or_a_lost_connection_ends_the_command() {
    let stopping = Web::new(|r: &Value| {
        Ok(Reply {
            stop: r["question"]["id"].is_string(),
            answer: None,
        })
    });
    // Offline, except for the last report.
    let offline = Web::new(|r: &Value| match r["status"].as_str() {
        Some("running") => Err(Trouble::Unreachable),
        _ => Ok(Reply::default()),
    });
    let removed = Web::new(|_: &Value| Err(Trouble::Refused));
    let plan = json!([{"type": "open", "app": "Word"}]);
    go(Fake::with(vec![]), plan.clone(), &stopping);
    assert_eq!(stopping.last()["status"], "cancelled");
    go(Fake::with(vec![]), plan.clone(), &offline);
    assert_eq!(offline.last()["status"], "cancelled");
    go(Fake::with(vec![]), plan, &removed);
    assert_eq!(removed.last()["status"], "cancelled");
}

#[test]
fn an_answer_never_counts_for_a_later_question() {
    let stop = AtomicBool::new(false);
    let line = Line {
        progress: Mutex::default(),
        changed: Condvar::new(),
        stop: &stop,
    };
    // The yes to the first question arrives when the second one is open.
    let step = AtomicUsize::new(0);
    let web = Web::new(|r: &Value| {
        let first = step.fetch_add(1, Ordering::Relaxed) == 0;
        if first {
            line.tell(|p| p.question = Some((OTHER.into(), "B".into())));
        } else {
            line.tell(|p| p.over = true);
        }
        Ok(Reply {
            stop: false,
            answer: (r["question"]["text"] == "A").then_some(true),
        })
    });
    line.tell(|p| p.question = Some((ME.into(), "A".into())));
    line.beat(&web, ME, FAST);
    assert_eq!(held(&line.progress).answer, None);
    // Without an answer the question ends as a no.
    assert!(!line.ask("C", Duration::from_millis(5)));
}

#[test]
fn the_last_report_is_sent_again() {
    let tries = AtomicUsize::new(0);
    let web = Web::new(|r: &Value| {
        if r["status"] == "running" || tries.fetch_add(1, Ordering::Relaxed) > 1 {
            Ok(Reply::default())
        } else {
            Err(Trouble::Unreachable)
        }
    });
    let plan = json!([{"type": "open", "app": "Word"}]);
    go(Fake::with(vec![]).trusting(Trust::Full), plan, &web);
    assert_eq!(tries.load(Ordering::Relaxed), 3);
}

#[test]
fn only_a_native_yes_switches_it_on() {
    let store = Store::default();
    let remote = Remote::load(&store);
    assert_eq!(remote.status().device, None);
    let no = remote.switch_on(&store, ME, true, |_| false);
    assert_eq!((no, remote.status().device), (Err(Failure::Denied), None));
    assert_eq!(
        remote.switch_on(&store, "../x", true, |_| true),
        Err(Failure::Invalid)
    );
    remote.switch_on(&store, ME, true, |_| true).unwrap();
    assert_eq!(Remote::load(&store).status().device.as_deref(), Some(ME));
    remote.switch_off(&store).unwrap();
    assert!(remote.stop.load(Ordering::Relaxed));
    assert_eq!(Remote::load(&store).status().device, None);

    let late = |_: &str| remote.switch_off(&store).is_ok();
    assert_eq!(
        remote.switch_on(&store, ME, true, late),
        Err(Failure::Denied)
    );
    assert_eq!(remote.status().device, None);

    // The WebView's commands could never have stored this key.
    assert!(crate::secrets::write(&store, KEY, ME).is_err());

    let locked = Store(RefCell::default(), true);
    assert!(remote.switch_on(&locked, ME, true, |_| true).is_err());
    assert_eq!(remote.status().device, None);
    *held(&remote.device) = Some(ME.into());
    assert!(remote.switch_off(&locked).is_err());
    assert_eq!(remote.status().device, None);
}

#[test]
fn polls_only_for_the_allowed_device_and_one_at_a_time() {
    let remote = Remote::default();
    let web = Web::new(fine);
    let poll = |device: &str, busy: bool| {
        remote.poll(
            keys(device),
            &web,
            || busy,
            || {},
            |_| panic!("allowed already"),
            |command, _| {
                assert_eq!(remote.status().running.as_deref(), Some("öffne paint"));
                assert_eq!(command.id, ME);
                // A second poll while this one runs only renews the keys.
                let again = Keys {
                    access: "new".into(),
                    ..keys(ME)
                };
                let nothing = |_: &Command, _: &Line| -> End { panic!("runs already") };
                assert!(!remote.poll(again, &web, || false, || {}, |_| {}, nothing));
                assert_eq!(held(&remote.keys).access, "new");
                End::Completed(Some("Fertig".into()))
            },
        )
    };
    assert!(!poll(ME, false), "switched off");
    *held(&remote.device) = Some(ME.into());
    held(&remote.browsers).allowed.push(PHONE.into());
    assert!(!poll(OTHER, false), "another account");
    assert!(!poll(ME, true), "something else runs");
    assert_eq!(web.claims.load(Ordering::Relaxed), 0);
    assert!(poll(ME, false));
    assert_eq!(web.last()["message"], "Fertig");
    assert_eq!(remote.status().running, None);
    assert!(!poll(ME, false), "nothing waits");
    assert_eq!(web.claims.load(Ordering::Relaxed), 2);
}

#[test]
fn a_new_browser_needs_one_yes_at_the_pc() {
    let store = Store::default();
    let remote = Remote::load(&store);
    remote.switch_on(&store, ME, true, |_| true).unwrap();
    // One command from the phone: how it ended, and whether the PC wants to ask.
    let send = |remote: &Remote| {
        let web = Web::new(fine);
        let (asks, ran) = (RefCell::new(None), RefCell::new(false));
        assert!(remote.poll(
            keys(ME),
            &web,
            || false,
            || {},
            |browser| *asks.borrow_mut() = Some(browser),
            |_, _| {
                *ran.borrow_mut() = true;
                End::Completed(None)
            },
        ));
        let failure = web.last()["failure"].as_str().map(str::to_string);
        assert_eq!(failure.is_none(), *ran.borrow());
        (failure, asks.into_inner())
    };
    let new = (Some("browser_new".to_string()), Some(PHONE.to_string()));
    let refused = (Some("browser_refused".to_string()), None);

    assert_eq!(send(&remote), new);
    let yes = |question: &str| {
        assert!(question.contains("Code: 2B0E-7C3E"));
        // Never two questions at once.
        assert!(!remote.allow_browser(&store, OTHER, true, |_| panic!("second question")));
        true
    };
    assert!(remote.allow_browser(&store, PHONE, true, yes));
    assert_eq!(send(&remote), (None, None));
    assert_eq!(send(&Remote::load(&store)), (None, None), "kept");

    // Switching off forgets it, also when the yes comes late.
    remote.switch_off(&store).unwrap();
    remote.switch_on(&store, ME, true, |_| true).unwrap();
    assert_eq!(send(&remote), new);
    let late = |_: &str| remote.switch_off(&store).is_ok();
    assert!(!remote.allow_browser(&store, PHONE, true, late));
    remote.switch_on(&store, ME, true, |_| true).unwrap();
    assert_eq!(send(&remote), new);

    // A no is not asked again, and a few of them end all questions.
    assert!(!remote.allow_browser(&store, PHONE, true, |_| false));
    assert_eq!(send(&remote), refused);
    for browser in [ME, OTHER] {
        assert!(!remote.allow_browser(&store, browser, true, |_| false));
    }
    held(&remote.browsers).refused.retain(|b| b != PHONE);
    held(&remote.browsers).refused.push("another".into());
    assert_eq!(send(&remote), refused);

    // What cannot be saved does not count.
    let locked = Store(RefCell::default(), true);
    let remote = Remote::default();
    *held(&remote.device) = Some(ME.into());
    assert!(!remote.allow_browser(&locked, PHONE, true, |_| true));
    assert_eq!(send(&remote), new);
}

#[test]
fn reads_plans_strictly() {
    assert!(
        command(json!([{"type": "shell", "app": "cmd"}]))
            .plan()
            .is_err()
    );
    assert!(command(json!([])).plan().is_err());
    let many = vec![json!({"type": "play"}); MAX_STEPS + 1];
    assert!(command(json!(many)).plan().is_err());
    assert_eq!(command(Value::Null).plan(), Ok(None));
    let typing = json!([{"type": "type", "app": "Editor", "text": "Hallo", "field": null}]);
    let typing = command(typing).plan().unwrap();
    assert!(needs_chatgpt(None, false));
    assert!(needs_chatgpt(typing.as_deref(), true) && !needs_chatgpt(typing.as_deref(), false));
    assert!(!needs_chatgpt(Some(&[Action::Play]), true));
}

#[test]
fn a_question_back_reaches_the_browser_as_last_words() {
    let web = Web::new(fine);
    let stop = AtomicBool::new(false);
    follow(&web, &command(Value::Null), &stop, FAST, |_, _| {
        End::Asks("Welche Datei?".into())
    });
    let last = web.last();
    assert_eq!(
        (&last["status"], &last["message"], &last["failure"]),
        (
            &json!("completed"),
            &json!("Welche Datei?"),
            &json!("needs_input")
        )
    );
}

fn says(message: &str, asks: bool) -> Ending {
    Ending {
        message: message.into(),
        asks,
    }
}

#[test]
fn chatgpts_end_is_told_honestly() {
    let stop = AtomicBool::new(false);
    let line = Line {
        progress: Mutex::default(),
        changed: Condvar::new(),
        stop: &stop,
    };
    assert_eq!(
        ended(Ok(says("Da!", false)), &line),
        End::Completed(Some("Da!".into()))
    );
    assert_eq!(
        ended(Ok(says("Welche Datei?", true)), &line),
        End::Asks("Welche Datei?".into())
    );
    assert_eq!(
        ended(Err(AiFailure::Limit), &line),
        End::Failed("limit".into())
    );
    line.step(&Action::Play);
    line.show(&Event::Failed {
        failure: Failure::Denied,
    });
    assert_eq!(
        ended(Ok(Ending::default()), &line),
        End::Failed("denied".into())
    );
}

#[test]
fn only_talks_to_https() {
    assert_eq!(
        checked_origin("https://a.example/"),
        Some("https://a.example")
    );
    assert_eq!(checked_origin("http://a.example"), None);
    assert_eq!(checked_origin(""), None);
    let id = uuid().unwrap();
    assert!(is_id(&id) && id != uuid().unwrap());
}

#[test]
fn levels_apply_as_set_on_the_pc() {
    let stop = AtomicBool::new(false);
    let line = Line {
        progress: Mutex::default(),
        changed: Condvar::new(),
        stop: &stop,
    };
    for (level, plain, critical) in [
        (Trust::Always, true, true),
        (Trust::Critical, false, true),
        (Trust::Full, false, false),
    ] {
        let pc = FromWeb {
            pc: Fake::with(vec![window("mspaint", "Paint")]).trusting(level),
            line: &line,
        };
        assert_eq!((pc.asks(false), pc.asks(true)), (plain, critical));
    }
}

#[test]
fn talks_to_the_api_with_both_keys_of_the_device() {
    let server = crate::chatgpt::tests::serve_with(|path, _| match path {
        "/api/v1/devices/pc-commands/claim" => (
            200,
            json!({"command": {"id": ME, "browser": PHONE, "text": "mal was", "plan": null}})
                .to_string(),
        ),
        p if p == format!("/api/v1/devices/pc-commands/{ME}/report") => {
            (200, r#"{"stop":true,"answer":null}"#.into())
        }
        p if p.contains(OTHER) => (429, "{}".into()),
        _ => (403, r#"{"error":{}}"#.into()),
    });
    let remote = Remote::default();
    *held(&remote.keys) = keys(ME);
    let api = Api {
        origin: Box::leak(server.url.clone().into_boxed_str()),
        agent: crate::chatgpt::agent(),
        keys: remote.keys.clone(),
    };
    let command = api.claim().unwrap().unwrap();
    assert_eq!(
        (command.text.as_str(), command.plan()),
        ("mal was", Ok(None))
    );
    let progress = Progress::default();
    let body = report("running", &progress, None, None);
    let reply = Reply {
        stop: true,
        answer: None,
    };
    assert_eq!(api.report(ME, &body), Ok(reply));
    assert_eq!(api.report(OTHER, &body), Err(Trouble::Unreachable));
    assert_eq!(api.report("x", &body), Err(Trouble::Refused));
    for request in held(&server.seen).iter() {
        let request = request.to_lowercase();
        assert!(request.starts_with("post "));
        assert!(request.contains("authorization: bearer session\r\n"));
        assert!(request.contains(&format!("x-device-token: {ME}.secret\r\n")));
    }
}

#[test]
fn a_command_from_the_web_uses_mcp_servers_after_a_yes_in_the_browser() {
    use crate::mcp::tests::with_fake_server;
    use crate::pet_task;
    let tool = json!({"action": "tool", "server": "fake", "tool": "echo",
        "args": r#"{"text":"hallo"}"#, "message": ""});
    let done = json!({"action": "done", "message": "Fertig!"});
    for yes in [true, false] {
        let web = Web::new(move |report: &Value| {
            Ok(Reply {
                stop: false,
                answer: report["question"]["id"].is_string().then_some(yes),
            })
        });
        let answers = RefCell::new([tool.to_string(), done.to_string()].into_iter());
        let stop = AtomicBool::new(false);
        follow(&web, &command(Value::Null), &stop, FAST, |command, line| {
            let pc = FromWeb {
                pc: Fake::with(vec![]),
                line,
            };
            let mut result = Ok(Ending::default());
            with_fake_server(|toolbox| {
                result = pet_task::run(
                    &pc,
                    &mut None,
                    toolbox,
                    &pet_task::Wish {
                        text: command.text.clone(),
                        context: command.context.clone(),
                    },
                    true,
                    |_| Ok(answers.borrow_mut().next().unwrap()),
                    |event| line.show(&event),
                );
            });
            assert!(pc.pc.asked.borrow().is_empty(), "nothing asked on the PC");
            ended(result, line)
        });
        let reports = held(&web.reports).clone();
        let mut questions = reports
            .iter()
            .filter_map(|r| r["question"]["text"].as_str());
        assert!(questions.next().unwrap().contains("hallo"));
        // The input of the tool and its answer stay out of the steps.
        let last = web.last();
        assert_eq!(
            last["steps"][0]["action"],
            json!({"type": "tool", "server": "fake", "tool": "echo"})
        );
        let state = &last["steps"][0]["state"];
        if yes {
            assert_eq!(
                (&state["outcome"], &last["message"]),
                (&json!("done"), &json!("Fertig!"))
            );
        } else {
            assert_eq!(
                (&state["failure"], &last["status"]),
                (&json!("denied"), &json!("failed"))
            );
        }
    }
}
