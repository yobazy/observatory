//! Claude Code's own menu at a usage limit ("What do you want to do?": stop
//! and wait, wait and continue by itself, pay for more), read off the screen.
//! While it's up the thread takes no message: what's typed picks from it, and
//! two of its rows cost money. So it's only ever closed when every word of it
//! is one known here and the free, do-nothing row is the one marked; in any
//! doubt it's `Odd`, and left for you.
//!
//! Recorded from Claude Code 2.1.358 (fixtures/limit-*.raw). Esc and Return on
//! the first row both close it and do nothing else. Esc is the one pressed:
//! should the screen change in the moment before it lands, Esc can't pick the
//! row that costs money or say yes to a permission prompt, and Return can.

use super::screen::{drawn, rows_of, Tail};

/// What closes it.
pub const CLOSE: &str = "\x1b";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Menu {
    /// Not on screen.
    Gone,
    /// On screen, whole, as expected, with "Stop and wait" marked.
    Known,
    /// On screen in some other shape, and what's different: for you to answer.
    Odd(&'static str),
}

const TITLE: &str = "What do you want to do?";
const FOOTER: &str = "enter to confirm · esc to cancel";
const STOP: &str = "Stop and wait for limit to reset";
const WAIT: &str = "Wait here, then continue automatically";
const CREDITS: [&str; 2] = [
    "Switch to usage credits",
    "Add funds to continue with usage credits",
];
const UPGRADE: &str = "Upgrade your plan";

/// One row of a menu: its number, whether it's the marked one, its words.
struct Item {
    number: u32,
    marked: bool,
    words: String,
}

/// `  ❯ 1. Stop and wait…`, or None for a row that starts no item.
fn item(row: &str) -> Option<Item> {
    let t = row.trim();
    let (marked, t) = match t.strip_prefix('❯') {
        Some(rest) => (true, rest.trim_start()),
        None => (false, t),
    };
    let (number, words) = t.split_once(". ")?;
    if number.is_empty() || number.len() > 2 || !number.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(Item {
        number: number.parse().ok()?,
        marked,
        words: words.trim().to_string(),
    })
}

/// A row that's one line across the screen: the menu's upper edge (`▔`), or
/// the input box's, a permission prompt's and a rule's (`─`, `╌`).
fn edge(row: &str) -> Option<char> {
    let t = row.trim();
    let first = t.chars().next()?;
    let line = matches!(first, '▔' | '─' | '━' | '╌');
    (line && t.chars().count() >= 3 && t.chars().all(|c| c == first)).then_some(first)
}

fn indent(row: &str) -> usize {
    row.chars().take_while(|c| *c == ' ').count()
}

/// Words only this menu's rows have, whole or cut off.
fn is_ours(words: &str) -> bool {
    let starts = ["Stop and wait", "Wait here, then", "Upgrade your plan"];
    starts.iter().any(|k| words.starts_with(k)) || CREDITS.iter().any(|k| words.starts_with(k))
}

/// The limit's menu as it stands at the bottom of the screen. What a thread
/// wrote about it, further up, has the input box under it and doesn't count.
pub fn limit_menu(tail: &Tail) -> Menu {
    let Some(term) = drawn(tail) else {
        return Menu::Gone;
    };
    let rows = rows_of(&term, true);
    let top = rows.iter().rposition(|r| edge(r).is_some());
    let from = top.map_or(0, |t| t + 1);
    let rows_in: Vec<&String> = rows[from..]
        .iter()
        .filter(|r| !r.trim().is_empty())
        .collect();

    // Its title, its items (a long one goes on in rows set further in), and
    // what's under them.
    let (mut title, mut footer) = (Vec::new(), Vec::new());
    let mut items: Vec<Item> = Vec::new();
    let mut set_in = 0;
    for row in rows_in {
        if let Some(it) = item(row).filter(|_| footer.is_empty()) {
            set_in = row.chars().take_while(|c| !c.is_ascii_digit()).count();
            items.push(it);
        } else if items.is_empty() {
            title.push(row.trim());
        } else if footer.is_empty() && indent(row) > set_in {
            let last = items.last_mut().expect("there's one");
            last.words = format!("{} {}", last.words, row.trim());
        } else {
            footer.push(row.trim());
        }
    }
    if !items.iter().any(|i| is_ours(&i.words)) {
        // The same frame with none of the words: this menu reworded, or
        // another. Either way what's typed would pick from it.
        return match top.is_some_and(|t| edge(&rows[t]) == Some('▔')) && !items.is_empty() {
            true => Menu::Odd("it's at a menu Observatory doesn't know"),
            false => Menu::Gone,
        };
    }
    if top.is_none_or(|t| edge(&rows[t]) != Some('▔'))
        || title.join(" ") != TITLE
        || footer.join(" ") != FOOTER
    {
        return Menu::Odd("only part of its usage-limit menu can be read");
    }
    if !as_expected(&items) {
        return Menu::Odd("its usage-limit menu has other choices than Observatory knows");
    }
    let marked: Vec<u32> = items
        .iter()
        .filter(|i| i.marked)
        .map(|i| i.number)
        .collect();
    if marked != [1] {
        return Menu::Odd(
            "another choice than \"Stop and wait\" is marked in its usage-limit menu",
        );
    }
    Menu::Known
}

/// The rows known here, in their order and numbered from 1: stop, then any
/// of wait, credits and upgrade.
fn as_expected(items: &[Item]) -> bool {
    let numbered = items.iter().zip(1..).all(|(i, n)| i.number == n);
    let mut words = items.iter().map(|i| i.words.as_str()).peekable();
    let stop = words.next() == Some(STOP);
    words.next_if(|w| w.starts_with(WAIT));
    words.next_if(|w| CREDITS.contains(w));
    words.next_if(|w| *w == UPGRADE);
    numbered && stop && words.next().is_none()
}
