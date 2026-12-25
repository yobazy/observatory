//! What the apps are told of who acts, and what they say kept.

use super::state_at;
use super::store::{self, Beat, Going, Led, Note};
use serde_json::{json, Value};

/// A fresh folder of its own, removed when the test is done.
pub(super) struct Dir(std::path::PathBuf);
impl Dir {
    pub(super) fn new(name: &str) -> Dir {
        let dir = std::env::temp_dir().join(format!("obs-hand-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Dir(dir)
    }
    pub(super) fn path(&self) -> &std::path::Path {
        &self.0
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const NOW: i64 = 1_800_000_000_000;

fn note(client: &str, at: i64) -> Note {
    serde_json::from_value(json!({ "client": client, "at": at, "leads": [{ "projectId": "p" }] }))
        .unwrap()
}

#[test]
fn an_apps_word_is_kept_as_it_said_it_in_place_of_its_last() {
    let dir = Dir::new("t1");
    let file = store::path(dir.path(), "k");
    for n in [note("mac", 1), note("dev", 2), note("mac", 3)] {
        store::change(&file, |s| s.noted(n)).unwrap();
    }
    let s = store::read(&file).unwrap();
    let kept: Vec<_> = s.notes.iter().map(|n| (n.client.as_str(), n.at)).collect();
    assert_eq!(kept, [("dev", 2), ("mac", 3)]);
    let back: Value = serde_json::to_value(&s.notes[1]).unwrap();
    assert_eq!(back["leads"][0]["projectId"], "p");
}

#[test]
fn an_app_that_doesnt_know_yet_what_was_spent_elsewhere_leaves_what_it_said_last() {
    let mut s = store::Store::default();
    let say = |client: &str, at: i64, spent: Option<Value>| {
        let mut n = note(client, at);
        if let Some(spent) = spent {
            n.rest.insert("spent".into(), spent);
        }
        n
    };
    let of = |s: &store::Store, client: &str| {
        let n = s.notes.iter().find(|n| n.client == client).unwrap();
        (n.at, n.rest.get("spent").cloned())
    };
    s.noted(say("mac", 1, Some(json!([[1, 8.0]]))));
    s.noted(say("dev", 2, None));
    s.noted(say("mac", 3, None));
    assert_eq!(of(&s, "mac"), (3, Some(json!([[1, 8.0]]))));
    assert_eq!(of(&s, "dev"), (2, None));
    // Nothing spent, or no budget any more, is a word of its own.
    s.noted(say("mac", 4, Some(json!([]))));
    assert_eq!(of(&s, "mac"), (4, Some(json!([]))));
}

#[test]
fn a_file_that_cant_be_made_out_turns_nothing_on() {
    let dir = Dir::new("t2");
    std::fs::write(store::path(dir.path(), "k"), "{").unwrap();
    let file = store::path(dir.path(), "k");
    let shown = state_at(dir.path(), "k", "pc".into(), NOW);
    assert!(!shown.running && shown.why.unwrap().contains("can't be made out"));
    assert!(store::change(&file, |s| s.off = false).is_err());
    // Setting the switch puts it right.
    store::switch(&file, false).unwrap();
    assert!(store::read(&file).unwrap().off);
}

#[test]
fn it_acts_only_while_its_rules_are_heard_from() {
    let dir = Dir::new("t3");
    let state = |now| state_at(dir.path(), "k", "pc".into(), now);
    let none = state(NOW);
    assert!(none.on && !none.running);
    assert_eq!(none.why.as_deref(), Some("its server isn't running"));
    let going = Going {
        since: Some(NOW - 60_000),
        seen: Some(NOW),
        beat: Beat {
            leads: vec![Led {
                id: "L".into(),
                level: 4,
            }],
            left: 0,
        },
        why: None,
        at: NOW,
    };
    store::set_going(dir.path(), "k", &going);
    let there = state(NOW + 10_000);
    assert!(there.running && there.why.is_none());
    assert_eq!(
        (there.leads, there.levels.get("L")),
        (vec!["L".into()], Some(&4))
    );
    assert!(!state(NOW + store::FRESH_MS).running);
    // Switched on again under a serve that's there: not "isn't running".
    let on_again = Going {
        seen: Some(NOW - 2 * store::FRESH_MS),
        ..going.clone()
    };
    store::set_going(dir.path(), "k", &on_again);
    assert_eq!(state(NOW).why.as_deref(), Some("it's just starting"));
    store::set_going(dir.path(), "k", &going);
    // The clock was put back: what it said then is no word on now.
    assert!(!state(NOW - 3_600_000).running);
    // A serve that can't says why.
    let why = Some("Node.js isn't installed there".to_string());
    store::set_going(
        dir.path(),
        "k",
        &Going {
            why: why.clone(),
            ..going
        },
    );
    let cant = state(NOW + 1_000);
    assert_eq!((cant.running, cant.why), (false, why));
    store::change(&store::path(dir.path(), "k"), |s| s.off = true).unwrap();
    let off = state(NOW + 1_000);
    assert_eq!((off.on, off.why), (false, None));
}
