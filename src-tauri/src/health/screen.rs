//! A thread's terminal, read from the end of its output ring (nebula's
//! TailOutput) without a terminal emulator: the escape sequences go, and so
//! does faint text (the input box's placeholder is drawn dim), and every
//! cursor move or erase starts a new fragment. The newest frame is drawn
//! last, so the last input line in the bytes is the one on screen.

use super::context::is_limit_text;
use super::rules::Screen;

/// The bytes as fragments of plain text, faint text left out.
pub fn fragments(bytes: &[u8]) -> Vec<String> {
    pieces(bytes, false)
}

/// `colours` reads a colour's own numbers as part of it. Without it the 2
/// in `38;2;r;g;b` counts as faint, as it always has here: Claude Code
/// 2.1.353 colours its screen that way, so session health sees no input box
/// on it and waits. Left so until that's tried on its own; threads working
/// together (team/) read with `colours`.
fn pieces(bytes: &[u8], colours: bool) -> Vec<String> {
    let text = String::from_utf8_lossy(bytes);
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut faint = false;
    let mut chars = text.chars().peekable();
    let cut = |cur: &mut String, out: &mut Vec<String>| {
        if !cur.trim().is_empty() {
            out.push(std::mem::take(cur));
        } else {
            cur.clear();
        }
    };
    while let Some(c) = chars.next() {
        match c {
            '\x1b' => match chars.next() {
                Some('[') => {
                    let mut params = String::new();
                    let mut end = ' ';
                    for p in chars.by_ref() {
                        if ('\x40'..='\x7e').contains(&p) {
                            end = p;
                            break;
                        }
                        params.push(p);
                    }
                    if end == 'm' {
                        let mut codes = params.split(';');
                        while let Some(code) = codes.next() {
                            match code {
                                "2" => faint = true,
                                "" | "0" | "22" => faint = false,
                                // A colour's own numbers aren't codes: the 2
                                // in `38;2;r;g;b` doesn't dim what follows.
                                "38" | "48" | "58" if colours => match codes.next() {
                                    Some("2") => drop(codes.nth(2)),
                                    Some("5") => drop(codes.next()),
                                    _ => {}
                                },
                                _ => {}
                            }
                        }
                    } else if "ABEFHJKfdG".contains(end) {
                        cut(&mut cur, &mut out);
                    } else if end == 'C' {
                        // A move right stands for spaces.
                        cur.push(' ');
                    }
                }
                Some(']') => {
                    // OSC, to BEL or ST.
                    while let Some(p) = chars.next() {
                        if p == '\x07' || (p == '\x1b' && chars.next_if_eq(&'\\').is_some()) {
                            break;
                        }
                    }
                }
                _ => {}
            },
            '\r' | '\n' => cut(&mut cur, &mut out),
            c if c.is_control() => {}
            c if !faint => cur.push(c),
            _ => {}
        }
    }
    cut(&mut cur, &mut out);
    out
}

/// The input line's marks: Claude Code's `>` (in its box or not), Codex's
/// `›`, and `❯`.
fn input_of(line: &str) -> Option<&str> {
    let t = line.trim_start().trim_start_matches('│').trim_start();
    for mark in ['>', '›', '❯'] {
        if let Some(rest) = t.strip_prefix(mark) {
            if rest.is_empty() || rest.starts_with(' ') || rest.starts_with('\u{a0}') {
                return Some(rest);
            }
        }
    }
    None
}

/// Whether the terminal is at its input box with nothing typed in it.
pub fn prompt_state(bytes: &[u8]) -> Screen {
    input_state(&fragments(bytes))
}

/// The same, reading true-colour codes as colours (see `pieces`).
pub fn prompt_now(bytes: &[u8]) -> Screen {
    input_state(&pieces(bytes, true))
}

fn input_state(frags: &[String]) -> Screen {
    let Some(input) = frags.iter().rev().take(40).find_map(|f| input_of(f)) else {
        return Screen::Unknown;
    };
    let typed = input
        .trim_end()
        .trim_end_matches('│')
        .trim_matches(|c: char| c.is_whitespace());
    if typed.is_empty() {
        Screen::Idle
    } else {
        Screen::Draft
    }
}

/// The limit line, when a CLI's last word on screen was a usage limit (as
/// src/nebula/limits.ts reads Codex's and Cursor's).
pub fn limit_line(bytes: &[u8]) -> Option<String> {
    let frags = fragments(bytes);
    let last: Vec<&String> = frags.iter().rev().take(12).collect();
    let busy = |l: &str| {
        let l = l.to_lowercase();
        l.contains("esc to interrupt") || l.contains("ctrl+c to stop")
    };
    if last.iter().any(|l| busy(l)) {
        return None;
    }
    last.iter().find(|l| is_limit_text(l)).map(|l| {
        l.trim_start_matches(|c: char| c.is_whitespace() || "■⚠✗×•▪-".contains(c))
            .trim()
            .to_string()
    })
}
