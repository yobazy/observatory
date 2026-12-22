use super::*;

/// A database as OpenCode 1.19 lays one out, in a folder of its own.
pub(crate) struct Db {
    pub(crate) path: PathBuf,
    c: Connection,
}

impl Db {
    pub(crate) fn new(name: &str) -> Db {
        let dir = std::env::temp_dir().join(format!("opencode-log-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("opencode.db");
        let c = Connection::open(&path).unwrap();
        c.execute_batch(
            "CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
             CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);",
        )
        .unwrap();
        Db { path, c }
    }

    /// A message of `ses_1` sent at `at` seconds past 2026-12-22T20:00:00Z.
    pub(crate) fn message(&self, id: &str, at: i64, data: Value) {
        let ms = BASE + at * 1000;
        self.c
            .execute(
                "INSERT OR REPLACE INTO message VALUES (?1, 'ses_1', ?2, ?2, ?3)",
                rusqlite::params![id, ms, data.to_string()],
            )
            .unwrap();
    }

    pub(crate) fn part(&self, id: &str, message: &str, updated: i64, data: Value) {
        self.c
            .execute(
                "INSERT OR REPLACE INTO part VALUES (?1, ?2, 'ses_1', ?3, ?3, ?4)",
                rusqlite::params![id, message, updated, data.to_string()],
            )
            .unwrap();
    }
}

impl Drop for Db {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(self.path.parent().unwrap());
    }
}

/// 2026-12-22T20:00:00Z in Unix ms.
pub(crate) const BASE: i64 = 1_797_969_600_000;

fn told(message: Value, parts: &[Value]) -> Vec<Value> {
    let parts: Vec<_> = parts
        .iter()
        .enumerate()
        .map(|(i, p)| (format!("prt_{i}"), p.clone()))
        .collect();
    as_claude(&message, &parts, BASE)
        .iter()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

fn answer(parts: &[Value]) -> Vec<Value> {
    told(json!({ "role": "assistant" }), parts)
}

#[test]
fn a_prompt_is_what_you_typed_without_what_the_cli_added() {
    let lines = told(
        json!({ "role": "user" }),
        &[
            json!({ "type": "text", "text": "look at this" }),
            json!({ "type": "text", "text": "Called the Read tool", "synthetic": true }),
            json!({ "type": "file", "mime": "image/png", "url": "data:image/png;base64,AA" }),
        ],
    );
    assert_eq!(
        lines,
        [
            json!({ "type": "user", "timestamp": "2026-12-22T20:00:00.000Z", "message": { "content": [
            { "type": "text", "text": "look at this" }, { "type": "image" }
        ] } })
        ]
    );
    let added = json!({ "type": "text", "text": "Continue", "synthetic": true });
    assert!(told(json!({ "role": "user" }), &[added]).is_empty());
}

#[test]
fn a_command_that_exits_badly_failed_though_its_call_completed() {
    let lines = answer(&[
        json!({ "type": "tool", "tool": "bash", "callID": "call_1", "state": {
        "status": "completed", "input": { "command": "npm test" }, "output": "1 failing\n",
        "metadata": { "exit": 1 }, "time": { "start": BASE + 1000, "end": BASE + 2500 } } }),
    ]);
    assert_eq!(
        lines[0]["message"]["content"][0],
        json!({ "type": "tool_use", "id": "prt_0", "name": "Bash", "input": { "command": "npm test" } })
    );
    assert_eq!(
        lines[1]["message"]["content"][0],
        json!({ "type": "tool_result", "tool_use_id": "prt_0", "is_error": true, "content": "Exit code 1\n1 failing\n" })
    );
    assert_eq!(lines[1]["timestamp"], "2026-12-22T20:00:02.500Z");
}

#[test]
fn an_edit_carries_its_patch_and_claude_codes_names() {
    let lines = answer(&[json!({ "type": "tool", "tool": "edit", "state": {
        "status": "completed", "input": { "filePath": "/r/a.js", "oldString": "a", "newString": "b" },
        "output": "Edit applied successfully.",
        "metadata": { "diff": "Index: /r/a.js\n===\n--- /r/a.js\n+++ /r/a.js\n@@ -1,1 +1,1 @@\n-a\n+b\n" } } })]);
    let call = &lines[0]["message"]["content"][0];
    assert_eq!(call["name"], "Edit");
    assert_eq!(
        call["input"],
        json!({ "file_path": "/r/a.js", "old_string": "a", "new_string": "b" })
    );
    assert_eq!(
        lines[1]["toolUseResult"]["structuredPatch"],
        json!([{ "oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-a", "+b"] }])
    );
}

#[test]
fn a_call_still_running_or_waiting_on_you_has_no_result() {
    for status in ["pending", "running"] {
        let lines = answer(&[json!({ "type": "tool", "tool": "bash", "state": {
            "status": status, "input": { "command": "sleep 9" } } })]);
        assert_eq!(lines.len(), 1, "{status}");
    }
}

#[test]
fn a_records_shape_it_doesnt_know_is_passed_over() {
    let lines = answer(&[
        json!({ "type": "step-start", "snapshot": "2a17" }),
        json!({ "type": "from-a-later-version" }),
        json!("not even an object"),
        json!({ "type": "tool" }),
        json!({ "type": "text", "text": "Still here." }),
    ]);
    assert_eq!(
        lines.last().unwrap()["message"]["content"][0]["text"],
        "Still here."
    );
}

#[test]
fn it_is_told_again_only_when_a_record_changed() {
    let db = Db::new("changed");
    db.message("msg_1", 0, json!({ "role": "user" }));
    db.part(
        "prt_1",
        "msg_1",
        BASE,
        json!({ "type": "text", "text": "hello" }),
    );
    let mut source = Source::new("ses_1");
    assert_eq!(source.changed(&db.path).unwrap().unwrap().len(), 1);
    assert_eq!(source.changed(&db.path).unwrap(), None);
    // The same record, filled in: no new row to count.
    db.part(
        "prt_1",
        "msg_1",
        BASE + 1,
        json!({ "type": "text", "text": "hello there" }),
    );
    let again = source.changed(&db.path).unwrap().unwrap();
    assert!(again[0].contains("hello there"));
    let mut other = Source::new("ses_2");
    assert!(other.changed(&db.path).unwrap().unwrap().is_empty());
}

#[test]
fn a_steps_whole_output_is_read_back_only_for_its_own_thread() {
    let db = Db::new("output");
    db.part(
        "prt_1",
        "msg_1",
        BASE,
        json!({ "type": "tool", "tool": "bash", "state": { "output": "all of it" } }),
    );
    db.part(
        "prt_2",
        "msg_1",
        BASE,
        json!({ "type": "tool", "tool": "bash", "state": { "error": "no such file" } }),
    );
    let out = |session, part| output(&db.path, session, part).unwrap();
    assert_eq!(out("ses_1", "prt_1").as_deref(), Some("all of it"));
    assert_eq!(out("ses_1", "prt_2").as_deref(), Some("no such file"));
    assert_eq!(out("ses_2", "prt_1"), None);
}
