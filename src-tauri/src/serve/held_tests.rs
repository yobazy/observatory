use super::super::held_watch::{keys, moment, Moment};
use super::*;

const T: i64 = 1_796_000_000_000;

fn ask(id: &str, agent: &str, text: &str, files: &[&str]) -> Ask {
    Ask {
        id: id.into(),
        agent: agent.into(),
        text: text.into(),
        files: files.iter().map(|f| f.to_string()).collect(),
        turn: false,
    }
}

/// What may be typed now: each message's id and words.
fn ready(b: &Book) -> Vec<(String, String)> {
    b.ready().into_iter().map(|m| (m.id, m.text)).collect()
}

fn state(b: &Book, id: &str) -> State {
    b.view_of(id).unwrap().state
}

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-held-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[test]
fn a_message_goes_once_its_files_are_all_here_with_their_paths_after_its_words() {
    let mut b = Book::default();
    let v = b.hold(ask("m1", "a1", "look at these ", &["f1", "f2"]), T);
    assert_eq!(v.unwrap().missing, 2);
    b.land("f2", "/tmp/u/2.mov", T);
    assert_eq!(ready(&b), []);
    b.land("f1", "/tmp/u/1.jpg", T);
    let words = "look at these /tmp/u/1.jpg /tmp/u/2.mov";
    assert_eq!(ready(&b), [("m1".into(), words.into())]);
    assert!(b.begin("m1"));
    b.finish("m1", Ok(()));
    assert_eq!(ready(&b), []);
    let v = b.view_of("m1").unwrap();
    assert_eq!((v.state, v.text.as_str()), (State::Sent, words));
}

#[test]
fn files_may_arrive_before_the_message_and_be_all_of_it() {
    let mut b = Book::default();
    b.land("f1", "/tmp/u/1.jpg", T);
    b.hold(ask("m1", "a1", "", &["f1"]), T).unwrap();
    assert_eq!(ready(&b), [("m1".into(), "/tmp/u/1.jpg".into())]);
}

#[test]
fn handed_over_again_a_message_is_the_same_one_and_is_not_typed_again() {
    let mut b = Book::default();
    b.hold(ask("m1", "a1", "hi", &[]), T).unwrap();
    b.begin("m1");
    assert_eq!(
        b.hold(ask("m1", "a1", "hi", &[]), T).unwrap().state,
        State::Typing
    );
    b.finish("m1", Ok(()));
    assert_eq!(
        b.hold(ask("m1", "a1", "hi", &[]), T).unwrap().state,
        State::Sent
    );
    assert_eq!(ready(&b), []);
}

#[test]
fn a_threads_messages_go_in_order_and_another_threads_does_not_wait() {
    let mut b = Book::default();
    b.hold(ask("m1", "a1", "the video", &["f1"]), T).unwrap();
    b.hold(ask("m2", "a1", "and this", &[]), T).unwrap();
    b.hold(ask("m3", "a2", "elsewhere", &[]), T).unwrap();
    assert_eq!(ready(&b), [("m3".into(), "elsewhere".into())]);
    b.land("f1", "/tmp/u/1.mov", T);
    let ids: Vec<String> = ready(&b).into_iter().map(|r| r.0).collect();
    assert_eq!(ids, ["m1", "m3"]);
}

#[test]
fn taken_back_a_message_never_goes_even_when_its_hand_over_comes_after() {
    let mut b = Book::default();
    b.hold(ask("m1", "a1", "hi", &[]), T).unwrap();
    assert_eq!(b.cancel("m1", T).unwrap().state, State::Cancelled);
    assert!(!b.begin("m1"));
    assert_eq!(b.cancel("m2", T).unwrap().state, State::Cancelled);
    let late = b.hold(ask("m2", "a1", "late", &[]), T).unwrap();
    assert_eq!(late.state, State::Cancelled);
    assert_eq!(ready(&b), []);
}

#[test]
fn one_that_went_or_is_going_in_is_not_taken_back() {
    let mut b = Book::default();
    b.hold(ask("m1", "a1", "hi", &[]), T).unwrap();
    b.begin("m1");
    assert_eq!(b.cancel("m1", T).unwrap().state, State::Typing);
    b.finish("m1", Ok(()));
    assert_eq!(b.cancel("m1", T).unwrap().state, State::Sent);
}

#[test]
fn a_restart_keeps_what_waits_and_does_not_type_again_what_was_going_in() {
    let dir = temp("restart");
    let path = dir.join("k.json");
    let held = Held::open(path.clone());
    let hold = |id: &str, a: &str| held.change(|b| b.hold(ask(id, a, "hi", &[]), T)).unwrap();
    hold("m1", "a1").unwrap();
    hold("m2", "a2").unwrap();
    assert_eq!(held.change(|b| b.begin("m1")), Ok(true));

    let again = Held::open(path.clone());
    let ids: Vec<String> = again.read(ready).into_iter().map(|r| r.0).collect();
    assert_eq!(ids, ["m2"]);
    let v = again.read(|b| b.view_of("m1")).unwrap();
    assert_eq!(v.state, State::Failed);
    assert!(v.error.unwrap().contains("may be in its terminal's input"));

    // The file says so too, for auto-clean, which reads that.
    let kept: Book = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(kept.view_of("m1").unwrap().state, State::Failed);

    use std::os::unix::fs::PermissionsExt;
    let mode = std::fs::metadata(&path).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_file_sent_twice_keeps_its_first_copy() {
    let dir = temp("twice");
    std::fs::create_dir_all(&dir).unwrap();
    let held = Held::open(dir.join("k.json"));
    let file = |n: &str| {
        let p = dir.join(n);
        std::fs::write(&p, "x").unwrap();
        p.to_string_lossy().into_owned()
    };
    let (one, two) = (file("1.mov"), file("2.mov"));
    assert_eq!(held.landed(Some("f1"), one.clone(), T), Ok(one.clone()));
    assert_eq!(held.landed(Some("f1"), two.clone(), T), Ok(one.clone()));
    assert!(!Path::new(&two).exists());
    // Gone from the disk since: the new copy is the file.
    std::fs::remove_file(&one).unwrap();
    let three = file("3.mov");
    assert_eq!(held.landed(Some("f1"), three.clone(), T), Ok(three.clone()));
    // No id, or one that isn't: saved, and no message's.
    let four = file("4.mov");
    assert_eq!(held.landed(None, four.clone(), T), Ok(four.clone()));
    assert_eq!(held.landed(Some("../x"), four.clone(), T), Ok(four));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn what_cannot_be_a_message_is_refused() {
    let mut b = Book::default();
    let many: Vec<String> = (0..41).map(|n| format!("f{n}")).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    let long = "x".repeat((1 << 20) + 1);
    for bad in [
        ask("", "a1", "hi", &[]),
        ask("m 1", "a1", "hi", &[]),
        ask("m1", "../a", "hi", &[]),
        ask("m1", "a1", "hi", &["f/1"]),
        ask("m1", "a1", "  ", &[]),
        ask("m1", "a1", "hi", &many),
        ask("m1", "a1", &long, &[]),
    ] {
        assert!(b.hold(bad.clone(), T).is_err(), "{:?}", bad.id);
    }
    assert!(b.cancel("a/b", T).is_err());
    assert_eq!(b, Book::default());
}

#[test]
fn a_box_with_something_in_it_holds_a_message_ten_minutes_then_gives_it_back() {
    let mut b = Book::default();
    b.hold(ask("m1", "a1", "hi", &[]), T).unwrap();
    b.box_taken("m1", T);
    b.box_taken("m1", T + 9 * 60_000);
    assert_eq!(state(&b, "m1"), State::Waiting);
    // A turn began meanwhile: the wait for the box starts over.
    b.unblock("m1");
    b.box_taken("m1", T + 11 * 60_000);
    assert_eq!(state(&b, "m1"), State::Waiting);
    b.box_taken("m1", T + 22 * 60_000);
    assert_eq!(state(&b, "m1"), State::Failed);
}

#[test]
fn files_that_never_come_fail_their_message_after_a_day() {
    let mut b = Book::default();
    b.hold(ask("m1", "a1", "hi", &["f1"]), T).unwrap();
    b.hold(ask("m2", "a2", "hi", &[]), T).unwrap();
    b.tidy(T + 23 * HOUR);
    assert_eq!(state(&b, "m1"), State::Waiting);
    b.tidy(T + 25 * HOUR);
    assert_eq!(state(&b, "m1"), State::Failed);
    // One waiting only on its thread keeps waiting.
    assert_eq!(state(&b, "m2"), State::Waiting);
    b.tidy(T + 9 * 24 * HOUR);
    assert_eq!(b, Book::default());
}

#[test]
fn a_thread_is_typed_to_only_when_a_key_cannot_answer_something_else() {
    let long = 60_000;
    assert_eq!(moment("finished", 0, false), Moment::AtRest);
    assert_eq!(moment("terminated", 0, true), Moment::AtRest);
    assert_eq!(moment("fresh", 5_000, false), Moment::NotNow);
    assert_eq!(moment("fresh", long, false), Moment::AtRest);
    assert_eq!(moment("needs_feedback", long, false), Moment::NotNow);
    assert_eq!(moment("running", long, false), Moment::Working);
    assert_eq!(moment("running", long, true), Moment::NotNow);
}

#[test]
fn codex_and_several_lines_get_a_paste() {
    assert_eq!(keys("claude", "one line"), "one line");
    assert_eq!(keys("claude", "two\nlines"), "\x1b[200~two\nlines\x1b[201~");
    assert_eq!(keys("codex", "one line"), "\x1b[200~one line\x1b[201~");
    // At the end of a file's name, Enter would pick from the CLI's file list.
    assert_eq!(keys("claude", "@\"/a b/p.txt\""), "@\"/a b/p.txt\" ");
    assert_eq!(
        keys("claude", "look\n\n@/p.txt"),
        "\x1b[200~look\n\n@/p.txt \x1b[201~"
    );
    assert_eq!(
        keys("claude", "@/p.txt\nthat one"),
        "\x1b[200~@/p.txt\nthat one\x1b[201~"
    );
}

#[test]
fn a_restart_ends_what_the_assistant_was_sending_and_keeps_yours() {
    let mut b = Book::default();
    for id in ["act-1-1", "mine"] {
        let ask = Ask {
            id: id.into(),
            agent: "t1".into(),
            text: "2 A".into(),
            ..Ask::default()
        };
        b.hold(ask, 0).unwrap();
    }
    assert!(b.restarted());
    assert_eq!(b.view_of("act-1-1").unwrap().state, State::Failed);
    assert_eq!(b.view_of("mine").unwrap().state, State::Waiting);
}
