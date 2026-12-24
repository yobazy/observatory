// Closing the limit menu, against a stand-in terminal that shows recorded
// screens and writes down every key it's given.
use super::limit_open::{open, Claims, Opened, Terminal};
use super::limit_stop::Left;
use super::screen::Tail;
use std::path::PathBuf;
use std::sync::Mutex;

const MENU: &[u8] = include_bytes!("fixtures/limit-menu.raw");
const THIRD: &[u8] = include_bytes!("fixtures/limit-menu-third.raw");
const CLOSED: &[u8] = include_bytes!("fixtures/limit-menu-fullscreen.raw");
const PERMISSION: &[u8] = include_bytes!("fixtures/limit-permission.raw");

/// Shows `before` in turn (its last for good), and `after` once a key came.
struct Fake {
    before: Mutex<Vec<&'static [u8]>>,
    after: &'static [u8],
    keys: Mutex<Vec<String>>,
}

fn fake(before: &[&'static [u8]], after: &'static [u8]) -> Fake {
    Fake {
        before: Mutex::new(before.to_vec()),
        after,
        keys: Mutex::new(Vec::new()),
    }
}

impl Terminal for Fake {
    async fn tail(&self) -> Option<Tail> {
        let mut left = self.before.lock().unwrap();
        let data = match (self.keys.lock().unwrap().is_empty(), left.len()) {
            (false, _) => self.after,
            (true, 1) => left[0],
            (true, _) => left.remove(0),
        };
        let data = data.to_vec();
        Some(Tail {
            cols: 120,
            rows: 40,
            data,
        })
    }

    async fn press(&self, keys: &str) -> Result<(), String> {
        self.keys.lock().unwrap().push(keys.into());
        Ok(())
    }
}

impl Fake {
    fn pressed(&self) -> Vec<String> {
        self.keys.lock().unwrap().clone()
    }
}

/// A claims file of its own.
fn claims(name: &str) -> Claims {
    let dir: PathBuf =
        std::env::temp_dir().join(format!("limit-open-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    Claims::new(&dir, "k")
}

fn run(f: &Fake, c: &Claims, left: Left) -> Opened {
    tauri::async_runtime::block_on(open(f, c, "a1", left, true))
}

#[test]
fn with_room_the_menu_is_closed_with_one_escape_and_the_box_is_seen_empty() {
    let f = fake(&[MENU], CLOSED);
    let c = claims("room");
    assert_eq!(run(&f, &c, Left::Room), Opened::Open);
    assert_eq!(f.pressed(), ["\x1b"]);
    // Its message is being typed: nobody else is let in for a moment.
    let other = fake(&[MENU], CLOSED);
    assert_eq!(run(&other, &c, Left::Room), Opened::Busy);
    assert!(other.pressed().is_empty());
}

#[test]
fn without_room_nothing_is_pressed() {
    for (left, until) in [
        (Left::Full(Some(7)), Some(7)),
        (Left::Full(None), None),
        (Left::Unknown, None),
    ] {
        let f = fake(&[MENU], CLOSED);
        assert_eq!(run(&f, &claims("full"), left), Opened::Full { until });
        assert!(f.pressed().is_empty());
    }
}

#[test]
fn anything_but_the_menu_as_expected_gets_no_key() {
    let f = fake(&[THIRD], CLOSED);
    assert!(matches!(
        run(&f, &claims("third"), Left::Room),
        Opened::Odd { .. }
    ));
    assert!(f.pressed().is_empty());
    let f = fake(&[PERMISSION], CLOSED);
    assert_eq!(run(&f, &claims("permission"), Left::Room), Opened::None);
    assert!(f.pressed().is_empty());
}

#[test]
fn a_screen_that_changed_since_it_was_first_read_gets_no_key() {
    let f = fake(&[MENU, PERMISSION], CLOSED);
    assert_eq!(run(&f, &claims("changed"), Left::Room), Opened::None);
    assert!(f.pressed().is_empty());
    let f = fake(&[MENU, THIRD], CLOSED);
    assert!(matches!(
        run(&f, &claims("moved"), Left::Room),
        Opened::Odd { .. }
    ));
    assert!(f.pressed().is_empty());
}

#[test]
fn a_menu_that_stays_or_a_prompt_behind_it_is_the_users() {
    for (after, name) in [(MENU, "stays"), (PERMISSION, "behind")] {
        let f = fake(&[MENU], after);
        let c = claims(name);
        assert!(
            matches!(run(&f, &c, Left::Room), Opened::Odd { .. }),
            "{name}"
        );
        assert_eq!(f.pressed().len(), 1, "never a second key");
        assert!(
            c.take("a1", chrono::Utc::now().timestamp_millis()),
            "let go of"
        );
    }
}

#[test]
fn one_has_a_menu_at_a_time_and_a_claim_left_behind_runs_out() {
    let c = claims("one");
    assert!(c.take("a1", 1_000));
    assert!(!c.take("a1", 2_000));
    assert!(c.take("a2", 2_000), "another thread's");
    assert!(c.take("a1", 60_000));
}

#[test]
fn a_stopped_threads_screen_with_no_input_box_is_not_taken_for_one_without_the_menu() {
    // What's left of the menu's bytes, its first rows gone.
    let f = fake(&[&MENU[MENU.len() - 200..]], CLOSED);
    assert!(matches!(
        run(&f, &claims("cut"), Left::Room),
        Opened::Odd { .. }
    ));
    assert!(f.pressed().is_empty());
}
