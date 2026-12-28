//! Writing to a thread for you (S176): which thread, which letters, what may
//! be typed, and how often.

use super::act::{gave, sendable, undo, Turn};
use super::cli::parse;
use super::find::{answer, choices, thread, Choice};
use super::log::{write_in, Act, End};
use super::turn::Heard;
use super::Ask;
use crate::assistant::context::Machine;
use crate::assistant::plan::{Proj, Thread, Tree, World};
use serde_json::json;

fn a_thread(id: &str, name: &str, project: &str) -> Thread {
    Thread {
        id: id.into(),
        worktree_id: format!("w-{project}"),
        name: name.into(),
        status: "finished".into(),
        archived: false,
        unseen: false,
        alive: true,
        kind: "claude".into(),
        orchestrator: false,
        status_changed_at: 0,
    }
}

fn world() -> World {
    let mut w = World::default();
    for p in ["garden", "storefront", "assistant"] {
        w.projects.push(Proj {
            id: p.into(),
            name: p.into(),
            repo_path: format!("/code/{p}"),
        });
        w.worktrees.push(Tree {
            id: format!("w-{p}"),
            project_id: p.into(),
            path: format!("/code/{p}"),
            branch: "main".into(),
            is_main: true,
        });
    }
    let mut gone = a_thread("t5", "Checkout copy", "storefront");
    gone.archived = true;
    w.threads = vec![
        a_thread("t1", "Login fix", "storefront"),
        a_thread("t2", "Docs login copy", "garden"),
        a_thread("t3", "Preview pane", "garden"),
        a_thread("me", "Assistant", "assistant"),
        gone,
    ];
    w
}

fn mac() -> Vec<Machine> {
    let m = json!([{ "name": "mac", "projects": [{ "name": "shop", "threads": [{ "name": "Cart badge", "state": "waiting" }] }] }]);
    serde_json::from_value(m).unwrap()
}

fn found(name: &str) -> Result<String, String> {
    thread(name, &world(), "me", &mac()).map(|t| t.id)
}

#[test]
fn a_thread_goes_by_its_id_its_name_or_all_the_words_said() {
    for (said, id) in [
        ("t2", "t2"),
        ("login fix", "t1"),
        ("the Login Fix thread", "t1"),
        ("docs", "t2"),
        ("storefront login", "t1"),
    ] {
        assert_eq!(found(said).as_deref(), Ok(id), "{said}");
    }
}

#[test]
fn one_that_isnt_plain_gets_nothing_and_says_why() {
    let two = found("login").unwrap_err();
    assert!(
        two.contains("2 fit") && two.contains("id t1") && two.contains("id t2"),
        "{two}"
    );
    // The start of a word isn't it, nor an archived thread, nor itself.
    for no in ["pre", "checkout", "assistant", "", "the"] {
        assert!(found(no).unwrap_err().starts_with("no thread"), "{no}");
    }
    assert!(found("cart badge")
        .unwrap_err()
        .starts_with("Cart badge is on mac"));
}

const CARD: &str = "**Login works**\n\n🟠 waiting on you\n\n**Needs you**\n\n1. Ship today?  A today · B Monday\n2. **What about the old page?**\n   - **A** ★ Remove it\n   - **B** Keep it\n   - **C** Ask again\n\n**Details**\n1. A thing I did\n- B is not an option\n\n**🟠 Keep open: two questions.**";

fn letters(c: &Choice) -> String {
    c.options.iter().map(|(l, _)| *l).collect()
}

#[test]
fn a_replys_questions_are_read_on_a_line_or_a_line_each() {
    let got: Vec<_> = choices(CARD).iter().map(|c| (c.n, letters(c))).collect();
    assert_eq!(got, [(1, "AB".to_string()), (2, "ABC".to_string())]);
    assert_eq!(choices(CARD)[1].options[0].1, "Remove it");
    assert!(choices("```\n1. Ship?  A yes · B no\n```").is_empty());
    assert!(choices("1. Do this\n2. Then that").is_empty());
}

#[test]
fn an_answer_goes_only_with_a_question_and_a_letter_that_are_there() {
    let asks = choices(CARD);
    let say = |s: &str| answer(s, &asks, "Login fix");
    assert_eq!(say("2 c").as_deref(), Ok("2 C"));
    assert_eq!(say("1A, 2 B").as_deref(), Ok("1 A, 2 B"));
    assert_eq!(answer("b", &asks[..1], "Login fix").as_deref(), Ok("1 B"));
    assert!(say("A").unwrap_err().contains("which question"));
    assert!(say("3 A").unwrap_err().contains("no such question"));
    assert!(say("1 C")
        .unwrap_err()
        .contains("it has A today · B Monday"));
    assert!(say("1 A, 1 B").unwrap_err().contains("twice"));
    for bad in ["yes", "2", "2 3 A", "ship it"] {
        assert!(say(bad).unwrap_err().contains("isn't an answer"), "{bad}");
    }
    assert!(answer("1 A", &[], "Login fix")
        .unwrap_err()
        .contains("isn't asking"));
}

#[test]
fn the_letter_has_to_be_in_your_own_message() {
    assert!(gave("reply 2 A to the login thread", 'A'));
    assert!(gave("tell login 2a", 'A'));
    assert!(!gave("answer the login thread for me", 'A'));
    assert!(!gave("reply 2 B to login", 'C'));
}

#[test]
fn only_words_are_typed() {
    assert_eq!(
        sendable("  ship it\r\nafter 5 ").as_deref(),
        Ok("ship it\nafter 5")
    );
    for no in [
        "",
        "  ",
        "/clear",
        "!rm -rf x",
        "# note",
        "a\u{1b}[201~b",
        "a\u{3}",
    ] {
        assert!(sendable(no).is_err(), "{no:?}");
    }
    assert!(sendable(&"x".repeat(9_000)).is_err());
}

#[test]
fn a_message_of_yours_sends_the_same_thing_once_and_five_at_most() {
    let of = |text: &str| Heard {
        text: text.into(),
        at: 1,
    };
    let mut t = Turn::default();
    let one = of("tell them all");
    assert!(t.take(&one, "t1", "go").is_ok());
    assert!(t.take(&one, "t1", "go").is_err());
    for n in 2..=5 {
        assert!(t.take(&one, &format!("t{n}"), "go").is_ok());
    }
    assert!(t.take(&one, "t6", "go").unwrap_err().contains("5 at most"));
    // Your next message starts over.
    assert!(t.take(&of("again"), "t1", "go").is_ok());
}

#[test]
fn an_undo_too_late_says_so() {
    assert!(!undo(u64::MAX));
}

#[test]
fn the_command_takes_a_thread_and_its_words() {
    let args = |a: &[&str]| parse(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    assert_eq!(
        args(&["tell", "login fix", "ship it"]),
        Ok(Ask::Tell {
            thread: "login fix".into(),
            text: "ship it".into()
        })
    );
    assert!(matches!(
        args(&["answer", "login", "2 A"]),
        Ok(Ask::Answer { .. })
    ));
    // Unquoted, which words are the thread's can't be told.
    for bad in [
        &["tell", "login", "ship", "it"][..],
        &["tell", "login"],
        &["answer"],
    ] {
        assert!(args(bad).is_err());
    }
}

#[test]
fn the_newest_five_hundred_are_kept_for_this_user_only() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("obs-acts-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let file = dir.join("acts.jsonl");
    for at in 0..503 {
        let act = Act {
            at,
            said: "tell login".into(),
            did: "tell".into(),
            to: "t1".into(),
            name: "Login fix".into(),
            text: "go".into(),
            end: End::Done,
            why: None,
        };
        write_in(&file, &act).unwrap();
    }
    let text = std::fs::read_to_string(&file).unwrap();
    let first: Act = serde_json::from_str(text.lines().next().unwrap()).unwrap();
    assert_eq!((text.lines().count(), first.at), (500, 3));
    let mode = std::fs::metadata(&file).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    std::fs::remove_dir_all(&dir).unwrap();
}
