//! Which threads are leads, for the phone (S77): a lead's thread shows there
//! as its project's chat, as on the desktop. The desktop keeps its leads on
//! its project cards (in the webview's storage, out of reach here), but it
//! writes every live agent's kind into `scopes.json` (S32, scopes.ts) for the
//! project guard, and that file is on this machine. This reads the leads out
//! of it: id, kind, project and level. No file (the desktop app never ran
//! here) is an empty list; the phone then knows leads by their names. A pet
//! picked on a card isn't in the file, so the phone shows a project lead's
//! default face until the cards live on the hub (S42).

use serde_json::{json, Value};
use std::path::Path;

/// The leads in the `scopes.json` at `path`: `{"leads": [...]}`, each
/// `{id, kind: "lead"|"top", project, level}`. Anything unreadable is no
/// leads.
pub fn roster_at(path: &Path) -> Value {
    let agents = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|v| v.get("agents").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    let leads: Vec<Value> = agents
        .iter()
        .filter_map(|a| {
            let kind = a.get("kind").and_then(Value::as_str)?;
            if kind != "lead" && kind != "top" {
                return None;
            }
            Some(json!({
                "id": a.get("id").and_then(Value::as_str)?,
                "kind": kind,
                "project": a.get("project").cloned().unwrap_or(Value::Null),
                "level": a.get("level").cloned().unwrap_or(Value::Null),
            }))
        })
        .collect();
    json!({ "leads": leads })
}

pub fn lead_roster() -> Value {
    roster_at(&crate::scope_guard::scopes_path())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A fresh folder of its own, removed when the test is done.
    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Dir {
            let dir = std::env::temp_dir().join(format!("obs-leads-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Dir(dir)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_leads_come_back_with_their_project_and_level() {
        let dir = Dir::new("roster");
        let path = dir.0.join("scopes.json");
        std::fs::write(
            &path,
            r#"{"agents":[
              {"id":"a1","name":"Fix login","kind":"task","project":"p1","level":2,"guarded":true},
              {"id":"a2","name":"Lead shop","kind":"lead","project":"p1","level":3,"notes":"~/n.md"},
              {"id":"a3","name":"Lead","kind":"top","project":"p9","level":null}
            ]}"#,
        )
        .unwrap();
        assert_eq!(
            roster_at(&path),
            json!({"leads": [
                {"id": "a2", "kind": "lead", "project": "p1", "level": 3},
                {"id": "a3", "kind": "top", "project": "p9", "level": null},
            ]})
        );
    }

    #[test]
    fn a_missing_or_broken_file_is_no_leads() {
        let dir = Dir::new("none");
        let path = dir.0.join("scopes.json");
        assert_eq!(roster_at(&path), json!({"leads": []}));
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(roster_at(&path), json!({"leads": []}));
    }
}
