//! A thread's terminal, read from the end of its output ring (nebula's
//! TailOutput) without a terminal emulator: the escape sequences go, and so
//! does faint text (the input box's placeholder is drawn dim), and every
//! cursor move or erase starts a new fragment. The newest frame is drawn
//! last, so the last input line in the bytes is the one on screen.
//! `prompt_now` does use one, for whoever can't be wrong about a draft.

use super::context::is_limit_text;
use super::rules::Screen;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::Value;

/// The bytes as fragments of plain text, faint text left out. The 2 in a
/// colour's `38;2;r;g;b` counts as faint, as it always has here: Claude Code
/// 2.1.353 colours its screen that way, so session health sees no input box
/// on it and waits. Left so until that's tried on its own; whoever has to
/// know what's typed reads with `prompt_now`.
pub fn fragments(bytes: &[u8]) -> Vec<String> {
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
                        for code in params.split(';') {
                            match code {
                                "2" => faint = true,
                                "" | "0" | "22" => faint = false,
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
    let frags = fragments(bytes);
    let input = frags.iter().rev().take(40).find_map(|f| input_of(f));
    input.map_or(Screen::Unknown, state_of)
}

fn state_of(input: &str) -> Screen {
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

/// The end of a terminal's output and the size it was laid out for.
#[derive(Clone, Debug, Default)]
pub struct Tail {
    pub cols: u16,
    pub rows: u16,
    pub data: Vec<u8>,
}

/// The most of it nebula gives.
pub const TAIL_BYTES: u32 = 64 * 1024;

impl Tail {
    /// From the daemon's `OutputTail` event.
    pub fn of(event: &Value) -> Option<Tail> {
        let t = event.get("tail")?;
        let size = |k: &str| t.get(k).and_then(Value::as_u64).map(|n| n as u16);
        Some(Tail {
            cols: size("cols")?,
            rows: size("rows")?,
            data: STANDARD.decode(t.get("data")?.as_str()?).ok()?,
        })
    }
}

/// The same as `prompt_state`, off the screen as it stands. The CLIs draw
/// only what changed, so a word typed after the box was drawn is a letter
/// here and there in the bytes, and nowhere near its mark.
pub fn prompt_now(tail: &Tail) -> Screen {
    let (rows, cols) = (tail.rows, tail.cols);
    // Too small to hold an input box, or for the emulator to draw on.
    if rows < 3 || cols < 3 {
        return Screen::Unknown;
    }
    let mut term = vt100::Parser::new(rows, cols, 0);
    // One that draws from where the cursor is was at the bottom by now.
    term.process(format!("\x1b[{rows};1H").as_bytes());
    term.process(&tail.data);
    let lines: Vec<String> = (0..rows)
        .map(|r| {
            let cell = |c| term.screen().cell(r, c);
            (0..cols)
                .filter_map(cell)
                .filter(|c| !c.is_wide_continuation())
                .map(|c| match c.contents() {
                    // Faint is the placeholder.
                    t if t.is_empty() || c.dim() => " ",
                    t => t,
                })
                .collect()
        })
        .collect();
    let found = |(i, l): (usize, &String)| Some((i, state_of(input_of(l)?)));
    let Some((at, state)) = lines.iter().enumerate().rev().find_map(found) else {
        return Screen::Unknown;
    };
    // A draft whose first lines are empty goes on under them, down to the
    // box's border; with none on screen, the next line is all there is to go by.
    let blank = |l: &&String| l.trim().is_empty();
    let border = |c: char| c.is_whitespace() || ('\u{2500}'..='\u{259f}').contains(&c);
    let line = |l: &&String| !blank(l) && l.chars().all(border) && l.contains(['─', '━']);
    let under = &lines[at + 1..];
    let end = under.iter().position(|l| line(&l)).unwrap_or(1);
    let more = under.iter().take(end).any(|l| !l.chars().all(border));
    match state {
        Screen::Idle if more => Screen::Draft,
        s => s,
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
