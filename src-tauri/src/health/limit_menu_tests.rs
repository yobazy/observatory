// The usage-limit menu, off Claude Code 2.1.358's own bytes: a full week made
// by a stand-in API, in terminals of the sizes named. The folder's name is
// changed. What it can't be made to draw is its bytes with words changed.
use super::limit_menu::{limit_menu, Menu};
use super::rules::Screen;
use super::screen::{prompt_now, Tail};

const MENU: &[u8] = include_bytes!("fixtures/limit-menu.raw");
const TWO: &[u8] = include_bytes!("fixtures/limit-menu-two.raw");
const FUNDS: &[u8] = include_bytes!("fixtures/limit-menu-funds.raw");
/// Down pressed twice: "Switch to usage credits" is marked.
const THIRD: &[u8] = include_bytes!("fixtures/limit-menu-third.raw");
const NARROW: &[u8] = include_bytes!("fixtures/limit-menu-44x40.raw");
const NARROWER: &[u8] = include_bytes!("fixtures/limit-menu-30x30.raw");
/// Up in full-screen mode, then closed with Esc.
const FULL_SCREEN: &[u8] = include_bytes!("fixtures/limit-menu-fullscreen.raw");
/// Up, closed with Esc, then "carry on please" sent and answered.
const SENT: &[u8] = include_bytes!("fixtures/limit-menu-sent.raw");
/// A command to approve whose description and file are the menu's own words.
const PERMISSION: &[u8] = include_bytes!("fixtures/limit-permission.raw");

fn tail(bytes: &[u8], cols: u16, rows: u16) -> Tail {
    let data = bytes.to_vec();
    Tail { cols, rows, data }
}

fn read(bytes: &[u8]) -> Menu {
    limit_menu(&tail(bytes, 120, 40))
}

/// `bytes` with `from` drawn as `to`, which must be there.
fn redrawn(bytes: &[u8], from: &str, to: &str) -> Vec<u8> {
    let text = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(text.contains(from), "{from:?} isn't in the recording");
    text.replace(from, to).into_bytes()
}

fn is_odd(m: Menu) -> bool {
    matches!(m, Menu::Odd(_))
}

/// How much of `bytes` has been written when `words` have been drawn the
/// `nth` time.
fn after(bytes: &[u8], words: &str, nth: usize) -> usize {
    let w = words.as_bytes();
    let mut at = bytes.windows(w.len()).enumerate();
    let mut found = at.by_ref().filter(|(_, b)| *b == w).map(|(i, _)| i);
    found.nth(nth).expect("it's drawn") + w.len()
}

#[test]
fn the_menu_is_known_with_stop_and_wait_marked_whatever_the_plan_offers() {
    for (bytes, what) in [(MENU, "credits"), (TWO, "two rows"), (FUNDS, "add funds")] {
        assert_eq!(read(bytes), Menu::Known, "{what}");
    }
    // To the readers of its input box it's never an empty one.
    assert_eq!(prompt_now(&tail(MENU, 120, 40)), Screen::Draft);
}

#[test]
fn rows_that_go_on_in_a_narrow_terminal_are_read_whole() {
    assert_eq!(limit_menu(&tail(NARROW, 44, 40)), Menu::Known);
    assert_eq!(limit_menu(&tail(NARROWER, 30, 30)), Menu::Known);
}

#[test]
fn a_menu_only_partly_on_screen_is_left_alone() {
    // Drawn for a wider terminal than it's read at, and for a taller one.
    for (cols, rows) in [(40, 40), (25, 40), (120, 6), (120, 8), (44, 5)] {
        let got = limit_menu(&tail(MENU, cols, rows));
        assert_ne!(got, Menu::Known, "{cols} by {rows}");
    }
    // Only its lower rows on screen.
    let low = "  ❯ 1. Stop and wait for limit to reset\r\n    2. Upgrade your plan\r\n\r\n  enter to confirm · esc to cancel";
    assert!(is_odd(limit_menu(&tail(low.as_bytes(), 120, 5))));
    // Its first bytes gone from what nebula kept: no title, no first row.
    let from = after(MENU, "Stop and wait for ", 0);
    assert_ne!(read(&MENU[from..]), Menu::Known);
    // Read halfway through being drawn.
    let half = after(MENU, "Switch", 0);
    assert_ne!(read(&MENU[..half]), Menu::Known);
}

#[test]
fn another_row_marked_is_left_alone() {
    assert!(is_odd(read(THIRD)));
}

#[test]
fn other_words_or_another_order_are_left_alone() {
    // "Stop and wait" third, and the marked first row the one that pays.
    let (stop, pay) = (
        "Stop and wait for limit to reset",
        "Switch to usage credits",
    );
    let swapped = redrawn(&redrawn(&redrawn(MENU, stop, "@"), pay, stop), "@", pay);
    assert!(is_odd(read(&swapped)));
    for (from, to) in [
        ("Upgrade", "Billing"),
        ("Upgrade", "Buy"),
        ("cancel", "leave"),
    ] {
        assert!(is_odd(read(&redrawn(MENU, from, to))), "{from} as {to}");
    }
}

#[test]
fn a_permission_prompt_that_quotes_the_menu_isnt_one() {
    assert_eq!(read(PERMISSION), Menu::Gone);
}

#[test]
fn closed_it_is_gone_and_the_box_is_empty() {
    assert_eq!(read(FULL_SCREEN), Menu::Gone);
    assert_eq!(prompt_now(&tail(FULL_SCREEN, 120, 40)), Screen::Idle);
    assert_eq!(read(SENT), Menu::Gone);
    // While it's still up in that mode it's known too.
    let up = after(FULL_SCREEN, "cancel\x1b[39m\x1b[K", 0);
    assert_eq!(read(&FULL_SCREEN[..up]), Menu::Known);
}

#[test]
fn the_menu_quoted_in_a_reply_above_the_input_box_isnt_one() {
    let edge = "▔".repeat(120);
    let rows = "  What do you want to do?\r\n\r\n  ❯ 1. Stop and wait for limit to reset\r\n    2. Upgrade your plan\r\n\r\n  enter to confirm · esc to cancel";
    let line = "─".repeat(120);
    let quoted = format!("\x1b[2J\x1b[H{edge}\r\n{rows}");
    assert_eq!(read(quoted.as_bytes()), Menu::Known, "on its own it is");
    let boxed = format!("{quoted}\r\n{line}\r\n❯\u{a0}\r\n{line}\r\n  ? for shortcuts");
    assert_eq!(read(boxed.as_bytes()), Menu::Gone);
    // Words under it, or a row more: something else is going on.
    assert!(is_odd(read(format!("{quoted}\r\n  and more").as_bytes())));
}
