use super::*;
use crate::mcp::tests::with_fake_server;
use crate::pc_control::tests::{Fake, window};
use crate::trust::Trust;
use std::cell::RefCell;

fn wish(text: &str) -> Wish {
    Wish {
        text: text.into(),
        context: None,
    }
}

fn said(message: &str) -> Result<Ending, AiFailure> {
    Ok(Ending {
        message: message.into(),
        asks: false,
    })
}

fn asked(message: &str) -> Result<Ending, AiFailure> {
    Ok(Ending {
        message: message.into(),
        asks: true,
    })
}

/// Runs a wish with ChatGPT's answers given; returns the end, the shown events
/// and what ChatGPT was sent last.
fn task(pc: &Fake, answers: &[&str]) -> (Result<Ending, AiFailure>, Vec<Value>, Vec<Value>) {
    task_with(pc, &mut Toolbox::none(), answers)
}

fn task_with(
    pc: &Fake,
    toolbox: &mut Toolbox,
    answers: &[&str],
) -> (Result<Ending, AiFailure>, Vec<Value>, Vec<Value>) {
    let left = RefCell::new(answers.iter());
    let (events, sent) = (RefCell::new(vec![]), RefCell::new(vec![]));
    let end = run(
        pc,
        &mut None,
        toolbox,
        &wish("öffne paint und male einen kreis"),
        true,
        |input| {
            *sent.borrow_mut() = input.to_vec();
            let next = left.borrow_mut().next();
            Ok(next.expect("asked once too often").to_string())
        },
        |e| events.borrow_mut().push(serde_json::to_value(e).unwrap()),
    );
    (end, events.into_inner(), sent.into_inner())
}

fn paint() -> Fake {
    Fake::with(vec![window("mspaint", "Unbenannt - Paint")])
}

const LOOK: &str = r#"{"action":"look","app":"Paint","message":""}"#;
const CIRCLE: &str = r#"{"action":"ellipse","app":null,"label":null,"text":null,"field":null,
    "points":[{"x":400,"y":200},{"x":600,"y":400}],"message":"Kreis"}"#;
const ASK: &str = r#"{"action":"ask","message":"Ich finde den Knopf nicht. Wie heißt er?"}"#;
const QUESTION: &str = "Ich finde den Knopf nicht. Wie heißt er?";
const DONE: &str = r#"{"action":"done","message":"Fertig!"}"#;

#[test]
fn draws_a_round_circle_in_paint() {
    let pc = paint();
    let (end, events, sent) = task(&pc, &[LOOK, CIRCLE, DONE]);
    assert_eq!(end, said("Fertig!"));
    let dragged = pc.dragged.borrow();
    // Two pixels per unit, window at (-200, 100): centre (800, 700), radius 200.
    for (x, y) in &dragged[0] {
        let r = f64::from(x - 800).hypot(f64::from(y - 700));
        assert!((r - 200.0).abs() < 2.0, "{x},{y}");
    }
    assert_eq!(dragged[0].first(), dragged[0].last());
    let kinds: Vec<&str> = events.iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["step", "done", "step", "done"]);
    assert_eq!(
        events[2]["action"],
        json!({"type": "draw", "what": "Kreis"})
    );
    assert_eq!(events[3]["outcome"], "drawn");
    let text = Value::from(sent).to_string();
    assert!(text.contains("500 units high") && text.contains("Button: Pinsel"));
    assert!(text.contains("Result: drawn"));
}

#[test]
fn only_the_newest_picture_is_sent() {
    let (_, _, sent) = task(&paint(), &[LOOK, LOOK, DONE]);
    let text = Value::from(sent).to_string();
    assert_eq!(text.matches("input_image").count(), 1);
}

#[test]
fn a_no_ends_the_task() {
    let mut pc = paint();
    pc.yes = false;
    let (end, events, _) = task(&pc, &[LOOK]);
    assert_eq!(end, Ok(Ending::default()));
    assert_eq!(events[1], json!({"kind": "failed", "failure": "denied"}));
}

#[test]
fn failures_go_back_to_chatgpt_but_not_forever() {
    let click = r#"{"action":"click","app":"Paint","label":"Gibt es nicht"}"#;
    let (end, _, sent) = task(&paint(), &[click, DONE]);
    assert_eq!(end, said("Fertig!"));
    assert!(Value::from(sent).to_string().contains("failed, not_found"));
    // Drawing before looking has no place to go.
    let pc = paint();
    let (_, events, _) = task(&pc, &[CIRCLE, DONE]);
    assert_eq!(events[1]["failure"], "no_picture");
    assert!(pc.dragged.borrow().is_empty());
}

#[test]
fn a_question_ends_the_task_and_says_so() {
    let (end, events, _) = task(&paint(), &[LOOK, ASK]);
    assert_eq!((end, events.len()), (asked(QUESTION), 2));
    // Without words it is no question.
    let (end, _, _) = task(&paint(), &[r#"{"action":"ask","message":" "}"#, DONE]);
    assert_eq!(end, said("Fertig!"));
}

#[test]
fn stuck_it_asks_the_user() {
    let click = r#"{"action":"click","app":"Paint","label":"Gibt es nicht"}"#;
    let nonsense = ["hm", "{}", r#"{"action":"shell"}"#, "{"];
    let ways: [(&[&str], Result<Ending, AiFailure>); 3] = [
        // The reason stands at the last step.
        (&[click; MAX_MISSES], Ok(Ending::default())),
        (&nonsense, Err(AiFailure::Confused)),
        (&[LOOK; MAX_STEPS], Err(AiFailure::TooManySteps)),
    ];
    for (answers, without_question) in ways {
        let (end, _, sent) = task(&paint(), &[answers, &[ASK]].concat());
        assert_eq!(end, asked(QUESTION));
        assert_eq!(sent.last(), Some(&says("user", STUCK)));
        // It is a question, whatever ChatGPT calls it.
        let (end, _, _) = task(&paint(), &[answers, &[DONE]].concat());
        assert_eq!(end, asked("Fertig!"));
        // No further step, and the old reason if there is no question either.
        let (end, events, _) = task(&paint(), &[answers, &[LOOK]].concat());
        assert_eq!(end, without_question);
        assert!(events.len() <= 2 * answers.len());
    }
}

#[test]
fn asks_nothing_for_a_drawing_at_the_middle_level() {
    let pc = paint().trusting(Trust::Critical);
    let (end, _, _) = task(&pc, &[LOOK, CIRCLE, DONE]);
    assert_eq!(end, said("Fertig!"));
    assert_eq!(pc.dragged.borrow().len(), 1);
    assert!(pc.asked.borrow().is_empty());

    // Dragging in other programs may move things.
    let mut pc = Fake::with(vec![window("outlook", "Paint")]).trusting(Trust::Critical);
    pc.yes = false;
    let (end, events, _) = task(&pc, &[LOOK, CIRCLE]);
    assert_eq!(
        (end, &events[3]["failure"]),
        (Ok(Ending::default()), &json!("denied"))
    );
}

#[test]
fn stop_ends_before_the_next_step() {
    let pc = paint();
    let think = |_: &[Value]| {
        pc.stopped.set(true);
        Ok(LOOK.into())
    };
    let end = run(
        &pc,
        &mut None,
        &mut Toolbox::none(),
        &wish("x"),
        true,
        think,
        |_| panic!("no step may start"),
    );
    assert_eq!(end, Err(AiFailure::Stopped));
}

#[test]
fn schema_lists_every_action_that_parses() {
    for action in schema(true)["properties"]["action"]["enum"]
        .as_array()
        .unwrap()
    {
        let answer = json!({"action": action, "app": "A", "label": "L", "text": "T",
            "server": "S", "tool": "T", "args": "{}",
            "points": [{"x": 1, "y": 1}, {"x": 2, "y": 2}], "message": "M"});
        assert!(parse(&answer.to_string()).is_some(), "{action}");
        assert!(
            instructions(Some("")).contains(&format!("{action}")),
            "{action}"
        );
    }
}

#[test]
fn stop_reaches_a_running_step() {
    let pc = paint();
    let answers = RefCell::new([LOOK, CIRCLE].iter());
    let think = |_: &[Value]| Ok(answers.borrow_mut().next().unwrap().to_string());
    let end = run(
        &pc,
        &mut None,
        &mut Toolbox::none(),
        &wish("x"),
        true,
        think,
        |event| {
            // Pressed right after the drawing step began.
            if matches!(&event, Event::Step { action } if action["type"] == "draw") {
                pc.stopped.set(true);
            }
        },
    );
    assert_eq!(end, Err(AiFailure::Stopped));
    assert!(pc.dragged.borrow().is_empty());
}

#[test]
fn tools_are_only_named_when_there_are_servers() {
    assert!(!schema(false).to_string().contains("server"));
    assert!(!instructions(None).contains("MCP"));
    let text = instructions(Some("Server \"files\""));
    assert!(text.ends_with("Server \"files\"") && text.contains("at most 1500 characters"));
    // Strict schemas want every field in the list of required ones.
    let schema = schema(true);
    let fields = schema["properties"].as_object().unwrap().len();
    assert_eq!(schema["required"].as_array().unwrap().len(), fields);
}

#[test]
fn chatgpt_gets_the_answer_of_a_tool() {
    let tool = |name: &str, args: &str| {
        json!({"action": "tool", "server": "fake", "tool": name, "args": args, "message": ""})
            .to_string()
    };
    let good = tool("echo", r#"{"text":"hallo"}"#);
    let bad = tool("broken", "{}");
    with_fake_server(|toolbox| {
        let pc = paint();
        let (end, events, sent) = task_with(&pc, toolbox, &[LOOK, &good, &bad, DONE]);
        assert_eq!(end, said("Fertig!"));
        assert_eq!(
            events[2]["action"],
            json!({"type": "tool", "server": "fake", "tool": "echo"})
        );
        assert_eq!(events[3]["outcome"], "done");
        assert_eq!(events[5]["failure"], "mcp_failed");
        let text = Value::from(sent).to_string();
        assert!(text.contains("you said hallo") && text.contains("this tool is broken"));
        // A tool does not replace the picture that ChatGPT looks at.
        assert_eq!(text.matches("input_image").count(), 1);
    });

    let mut pc = paint();
    pc.yes = false;
    with_fake_server(|toolbox| {
        let (end, events, _) = task_with(&pc, toolbox, &[&good]);
        assert_eq!(
            (end, &events[1]["failure"]),
            (Ok(Ending::default()), &json!("denied"))
        );
    });
}

#[test]
fn the_conversation_before_is_sent_as_information() {
    assert_eq!(wish("mach es").messages(), [says("user", "mach es")]);
    let long = format!(
        "old{}User: Paint\nResult on the PC: completed",
        "x".repeat(7000)
    );
    let sent = Wish {
        text: "male dort einen kreis".into(),
        context: Some(long),
    }
    .messages();
    assert_eq!(sent.len(), 2);
    let before = sent[0]["content"].as_str().unwrap();
    assert!(before.contains("Result on the PC: completed\n</data>") && !before.contains("gone"));
    let now = sent[1]["content"].as_str().unwrap();
    assert!(now.ends_with("male dort einen kreis"));
}
