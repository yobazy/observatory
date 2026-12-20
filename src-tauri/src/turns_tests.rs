use super::*;

fn read(lines: &[&str]) -> Reading {
    let mut r = Reading::default();
    for l in lines {
        r.read_line(l);
    }
    r
}

const PROMPT: &str =
    r#"{"type":"user","timestamp":"2026-10-14T01:00:00Z","message":{"content":"fix the build"}}"#;
const BASH: &str = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05Z","message":{"content":[{"type":"text","text":"Running it"},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"npm test","description":"Run the tests"}},{"type":"tool_use","id":"t2","name":"Edit","input":{"file_path":"/r/a.ts"}}]}}"#;
const RESULTS: &str = r#"{"type":"user","timestamp":"2026-10-14T01:00:09Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true},{"type":"tool_result","tool_use_id":"t2"}]}}"#;

#[test]
fn a_turn_collects_its_steps_and_their_results() {
    let r = read(&[PROMPT, BASH, RESULTS]);
    let t = r.turn.unwrap();
    assert_eq!(t.number, 1);
    assert_eq!(t.prompt, "fix the build");
    assert_eq!(t.said.as_deref(), Some("Running it"));
    assert_eq!(t.steps.len(), 2);
    assert_eq!(t.steps[0].target, "npm test");
    assert_eq!(t.steps[0].note.as_deref(), Some("Run the tests"));
    assert_eq!(t.steps[0].ok, Some(false));
    assert_eq!(t.steps[1].target, "/r/a.ts");
    assert_eq!(t.steps[1].ok, Some(true));
    assert_eq!(t.last - t.started, 9);
}

#[test]
fn a_failed_call_keeps_what_its_result_said() {
    let failed = r#"{"type":"user","timestamp":"2026-10-14T01:00:09Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"Exit code 1\nError: cannot find module './x'"},{"type":"tool_result","tool_use_id":"t2","content":[{"type":"text","text":"ok"}]}]}}"#;
    let t = read(&[PROMPT, BASH, failed]).turn.unwrap();
    assert_eq!(
        t.steps[0].error.as_deref(),
        Some("Exit code 1\nError: cannot find module './x'")
    );
    assert_eq!(t.steps[1].error, None);
    // No content, no text: as before.
    let t = read(&[PROMPT, BASH, RESULTS]).turn.unwrap();
    assert_eq!(t.steps[0].error, None);
}

#[test]
fn a_new_prompt_starts_a_new_turn() {
    let next = r#"{"type":"user","timestamp":"2026-10-14T02:00:00Z","message":{"content":[{"type":"text","text":"now push it"}]}}"#;
    let t = read(&[PROMPT, BASH, RESULTS, next]).turn.unwrap();
    assert_eq!(
        (t.number, t.prompt.as_str(), t.steps.len()),
        (2, "now push it", 0)
    );
}

#[test]
fn what_the_harness_adds_stays_in_the_turn() {
    let lines = [
        r#"{"type":"user","isMeta":true,"message":{"content":"Caveat: local command"}}"#,
        r#"{"type":"user","message":{"content":"<task-notification>done</task-notification>"}}"#,
        r#"{"type":"user","message":{"content":"Another Claude session sent a message: hi"}}"#,
        r#"{"type":"user","isSidechain":true,"message":{"content":"subagent prompt"}}"#,
    ];
    let mut all = vec![PROMPT];
    all.extend(lines);
    let t = read(&all).turn.unwrap();
    assert_eq!((t.number, t.prompt.as_str()), (1, "fix the build"));
}

#[test]
fn a_message_thats_only_a_paste_is_a_prompt() {
    let paste = r#"{"type":"user","message":{"content":[{"type":"text","text":"\n\n<pasted_content id=\"3aef\">\nRegister client\nLegal name\n</pasted_content id=\"3aef\">\n"}]}}"#;
    let t = read(&[PROMPT, BASH, RESULTS, paste]).turn.unwrap();
    assert_eq!(
        (t.number, t.prompt.as_str()),
        (2, "Register client\nLegal name")
    );
    let note = r#"{"type":"user","message":{"content":"Heres our convo: \n\n<pasted_content id=\"3aef\">\nhi\n</pasted_content id=\"3aef\">\n"}}"#;
    let t = read(&[note]).turn.unwrap();
    assert_eq!(t.prompt, "Heres our convo: \n\nhi");
}

fn with_pictures(text: &str, pictures: usize) -> serde_json::Value {
    let mut blocks = vec![serde_json::json!({"type": "text", "text": text})];
    blocks.extend(
        (0..pictures).map(|_| serde_json::json!({"type": "image", "source": {"data": ""}})),
    );
    serde_json::Value::Array(blocks)
}

#[test]
fn a_picture_keeps_the_words_after_it() {
    let p = typed_prompt(&with_pictures("[Image #1] what's wrong here?", 1));
    assert_eq!(p.as_deref(), Some("what's wrong here?"));
}

#[test]
fn several_pictures_keep_the_words_after_them() {
    let p = typed_prompt(&with_pictures("[Image #1] [Image #2]\ncompare these", 2));
    assert_eq!(p.as_deref(), Some("compare these"));
    let p = typed_prompt(&with_pictures("[Image #1] this one, then [Image #2]", 2));
    assert_eq!(p.as_deref(), Some("this one, then [Image #2]"));
}

#[test]
fn a_message_of_only_pictures_says_so() {
    let p = typed_prompt(&with_pictures("[Image #1] [Image #2]\n", 2));
    assert_eq!(p.as_deref(), Some("[image]"));
    // Older logs put each tag in a block of its own.
    let blocks = serde_json::json!([
        {"type": "text", "text": "[Image #1]"},
        {"type": "image", "source": {"data": ""}},
        {"type": "text", "text": "look at this"},
    ]);
    assert_eq!(typed_prompt(&blocks).as_deref(), Some("look at this"));
}

#[test]
fn words_that_only_mention_an_image_stay() {
    let text = "the [Image #1] tag hides my words";
    assert_eq!(typed_prompt(&with_pictures(text, 0)).as_deref(), Some(text));
    let text = "[Image of the logo] is wrong";
    assert_eq!(typed_prompt(&with_pictures(text, 0)).as_deref(), Some(text));
    assert_eq!(
        typed_prompt(&serde_json::json!(text)).as_deref(),
        Some(text)
    );
}

#[test]
fn an_interrupt_marks_the_turn() {
    let stop = r#"{"type":"user","message":{"content":[{"type":"text","text":"[Request interrupted by user]"}]}}"#;
    let r = read(&[PROMPT, BASH, stop]);
    let t = r.turn.unwrap();
    assert!(t.interrupted);
    assert_eq!((t.number, t.prompt.as_str()), (1, "fix the build"));
}

#[test]
fn a_long_turn_keeps_its_latest_steps() {
    let mut r = read(&[PROMPT]);
    for i in 0..MAX_STEPS + 5 {
        r.read_line(&format!(
            r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"x{i}","name":"Read","input":{{"file_path":"/f{i}"}}}}]}}}}"#
        ));
    }
    r.read_line(&format!(
        r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"x{}"}}]}}}}"#,
        MAX_STEPS + 4
    ));
    let t = r.turn.unwrap();
    assert_eq!((t.steps.len(), t.dropped), (MAX_STEPS, 5));
    assert_eq!(t.steps[0].target, "/f5");
    assert_eq!(t.steps.last().unwrap().ok, Some(true));
}

#[test]
fn questions_name_what_they_ask() {
    let ask = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"q","name":"AskUserQuestion","input":{"questions":[{"question":"Which port?"}]}}]}}"#;
    let t = read(&[PROMPT, ask]).turn.unwrap();
    assert_eq!(t.steps[0].target, "Which port?");
}

#[test]
fn a_codex_thread_reads_as_a_turn() {
    let item = |at: &str, item: &str| {
        format!(
            r#"{{"timestamp":"{at}","type":"event_msg","payload":{{"type":"item_completed","item":{item}}}}}"#
        )
    };
    let mut r = Reading {
        codex: true,
        ..Reading::default()
    };
    for raw in [
        item(
            "2026-10-14T01:00:00Z",
            r#"{"type":"UserMessage","content":[{"type":"text","text":"fix the build"}]}"#,
        ),
        item(
            "2026-10-14T01:00:04Z",
            r#"{"type":"CommandExecution","id":"e1","command":["zsh","-lc","npm test"],"parsed_cmd":[{"type":"unknown","cmd":"npm test"}],"status":"failed","exit_code":1}"#,
        ),
        item(
            "2026-10-14T01:00:09Z",
            r#"{"type":"FileChange","id":"f1","changes":{"/r/a.ts":{"type":"update"}}}"#,
        ),
        item(
            "2026-10-14T01:00:12Z",
            r#"{"type":"AgentMessage","content":[{"type":"Text","text":"Fixed it."}]}"#,
        ),
    ] {
        for l in codex_log::as_claude(&raw) {
            r.read_line(&l);
        }
    }
    let turn = r.turn.expect("a turn");
    assert_eq!(turn.prompt, "fix the build");
    assert_eq!(turn.said.as_deref(), Some("Fixed it."));
    let steps: Vec<_> = turn.steps.iter().map(|s| (s.tool.as_str(), s.ok)).collect();
    assert_eq!(steps, [("Bash", Some(false)), ("Edit", Some(true))]);
    assert_eq!(turn.last - turn.started, 12);
    assert_eq!(turn.said_end.as_deref(), Some("Fixed it."));
}

#[test]
fn a_long_reply_keeps_its_end() {
    let long = format!("{}\n\n**✅ Safe to close.**", "word ".repeat(400));
    let end = tail(&long);
    assert!(end.starts_with('…'));
    assert!(end.ends_with("**✅ Safe to close.**"));
    assert_eq!(end.chars().count(), MAX_TAIL + 1);
    assert_eq!(tail("  short  "), "short");
}

#[test]
fn a_codex_turn_is_open_from_its_start_to_its_end() {
    let mut r = Reading::default();
    let mut after = |kind: &str, more: serde_json::Value| {
        let mut payload = serde_json::json!({ "type": kind });
        payload
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        let line = serde_json::json!({ "timestamp": "2026-12-17T03:30:30Z", "type": "event_msg", "payload": payload });
        for l in codex_log::as_claude(&line.to_string()) {
            r.read_line(&l);
        }
        r.latest().map(|t| (t.number, t.open))
    };
    let said = |kind: &str, text: &str| serde_json::json!({ "item": { "type": kind, "id": "i", "content": [{ "type": "text", "text": text }] } });
    let turn = |id: &str| serde_json::json!({ "turn_id": id, "root_turn_id": "t1" });
    assert_eq!(
        after(
            "task_started",
            serde_json::json!({ "turn_attribution": { "turn_id": "t1", "parent_turn_id": null } })
        ),
        None
    );
    assert_eq!(
        after("item_completed", said("UserMessage", "audit the sidebar")),
        Some((1, Some(true)))
    );
    assert_eq!(
        after("item_completed", said("AgentMessage", "Looking now.")),
        Some((1, Some(true)))
    );
    // A subagent's turn ending inside it isn't its end.
    assert_eq!(after("task_complete", turn("t2")), Some((1, Some(true))));
    assert_eq!(after("task_complete", turn("t1")), Some((1, Some(false))));
    assert_eq!(
        after("task_started", serde_json::json!({})),
        Some((1, Some(true)))
    );
    assert_eq!(
        after("turn_aborted", serde_json::json!({})),
        Some((1, Some(false)))
    );
    // Claude Code's log says nothing of it here, and neither does the turn.
    assert_eq!(read(&[PROMPT]).latest().unwrap().open, None);
}
