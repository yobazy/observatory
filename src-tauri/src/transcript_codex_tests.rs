use super::*;
use crate::codex_log;

#[test]
fn a_codex_thread_reads_as_a_conversation() {
    let item = |raw: &str| codex_log::tests::event(serde_json::from_str(raw).unwrap());
    let mut r = Reading {
        codex: true,
        ..Reading::default()
    };
    let mut legacy = Reading {
        codex: true,
        ..Reading::default()
    };
    for raw in [
        item(r#"{"type":"UserMessage","content":[{"type":"text","text":"fix the build"}]}"#),
        item(r#"{"type":"AgentMessage","content":[{"type":"Text","text":"Looking."}]}"#),
        item(
            r#"{"type":"CommandExecution","id":"e1","command":["zsh","-lc","npm test"],"parsed_cmd":[],"status":"completed","exit_code":0}"#,
        ),
        item(r#"{"type":"ImageView","path":"file:///mnt/data/a%20b.png"}"#),
        item(r#"{"type":"FileChange","id":"f1","changes":{"/r/a.ts":{"type":"update"}}}"#),
        item(r#"{"type":"AgentMessage","content":[{"type":"Text","text":"Fixed it."}]}"#),
    ] {
        for l in codex_log::as_claude(&raw) {
            r.read_line(&l);
            if !raw.contains("ImageView") {
                legacy.read_line(&l);
            }
        }
    }
    let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
    assert_eq!(kinds, ["you", "claude", "steps", "claude"]);
    assert_eq!(r.entries[2].images, ["/mnt/data/a b.png"]);
    // Marks saved on the final reply before the upgrade still point to it.
    let marked = legacy.entries.back().unwrap();
    assert_eq!(r.entries[marked.n as usize], *marked);
    assert_eq!(r.entries[2].steps.len(), 2);
    assert!(r.entries[2].steps.iter().all(|s| s.ok == Some(true)));
}
