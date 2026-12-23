//! A thread's terminal, read from the end of its output ring (nebula's
//! TailOutput). Faint text is left out either way: the input box's
//! placeholder is drawn dim.
//!
//! The input box is read off the screen as the bytes leave it, drawn by a
//! terminal emulator (`prompt_now`): the CLIs redraw only what changed, so a
//! draft arrives as a few letters written at a place, far from the `❯` they
//! follow. The limit line is read from the text in the order it was written,
//! cut at every cursor move (`fragments`).

use super::context::is_limit_text;
use super::rules::Screen;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::Value;

/// One thing the terminal was sent.
enum Tok {
    Char(char),
    /// `ESC [`, its parameters and its last letter.
    Csi(String, char),
    /// A carriage return or a line feed.
    Line,
}

fn tokens(text: &str) -> Vec<Tok> {
    let mut out = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\x1b' => match chars.next() {
                Some('[') => {
                    let mut params = String::new();
                    while let Some(p) = chars.next_if(|p| ('\x20'..='\x3f').contains(p)) {
                        params.push(p);
                    }
                    // Cut short (the read began or ended inside it): dropped.
                    if let Some(end) = chars.next_if(|p| ('\x40'..='\x7e').contains(p)) {
                        out.push(Tok::Csi(params, end));
                    }
                }
                // OSC and the other strings, to BEL or ST.
                Some(']' | 'P' | 'X' | '^' | '_') => {
                    while let Some(p) = chars.next() {
                        if p == '\x07' || (p == '\x1b' && chars.next_if_eq(&'\\').is_some()) {
                            break;
                        }
                    }
                }
                // `ESC ( B` and its kind: the letter is part of it, not text.
                Some('\x20'..='\x2f') => {
                    while chars.next_if(|p| ('\x20'..='\x2f').contains(p)).is_some() {}
                    chars.next();
                }
                _ => {}
            },
            '\r' | '\n' => out.push(Tok::Line),
            c if c.is_control() => {}
            c => out.push(Tok::Char(c)),
        }
    }
    out
}

/// `ESC [ > 4 ; 2 m` sets a key mode and `ESC [ ? 25 h` a terminal one:
/// neither is what its letter means without the mark.
fn private(params: &str) -> bool {
    params.starts_with(['<', '=', '>', '?']) || params.contains(|c| ('\x20'..='\x2f').contains(&c))
}

/// The styles `ESC [ params m` sets, each with its own numbers: the 2 in a
/// colour's `38;2;r;g;b` (or `38:2::r:g:b`, or `38;5;2`) isn't faint.
fn styles(params: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut codes = params.split(';');
    while let Some(code) = codes.next() {
        let mut style = vec![code];
        // With colons, a code carries its own numbers.
        if matches!(code, "38" | "48" | "58") {
            let kind = codes.next();
            let more = match kind {
                Some("2") => 3,
                Some("5") => 1,
                _ => 0,
            };
            style.extend(kind);
            style.extend(codes.by_ref().take(more));
        }
        out.push(style.join(";"));
    }
    out
}

/// Whether text is faint after `ESC [ params m`.
fn faint_after(params: &str, faint: bool) -> bool {
    if private(params) {
        return faint;
    }
    let codes = styles(params);
    codes.iter().fold(faint, |was, code| {
        let head = code.split([';', ':']).next().unwrap_or("");
        match head.trim_start_matches('0') {
            "2" => true,
            "" | "22" => false,
            _ => was,
        }
    })
}

/// The bytes without underline colours (`58;2;r;g;b`): the emulator doesn't
/// know them and takes the 2 for faint, which would hide what's typed.
fn without_underline_colours(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut rest = bytes;
    while let Some(at) = rest.windows(2).position(|w| w == b"\x1b[") {
        let (before, seq) = rest.split_at(at + 2);
        out.extend_from_slice(before);
        let end = seq.iter().position(|b| !(0x20..=0x3f).contains(b));
        let end = end.unwrap_or(seq.len());
        let params = std::str::from_utf8(&seq[..end]).unwrap_or("");
        rest = &seq[end..];
        if rest.first() != Some(&b'm') || !params.contains("58") {
            out.extend_from_slice(&seq[..end]);
            continue;
        }
        let mut kept = styles(params);
        kept.retain(|s| !s.starts_with("58"));
        if kept.is_empty() {
            // Nothing left: `ESC [ m` would end the other styles.
            out.truncate(out.len() - 2);
            rest = &rest[1..];
        } else {
            out.extend_from_slice(kept.join(";").as_bytes());
        }
    }
    out.extend_from_slice(rest);
    out
}

/// The bytes as fragments of plain text, faint text left out, in the order
/// they were written: every cursor move or erase starts a new one.
fn fragments(bytes: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut faint = false;
    let cut = |cur: &mut String, out: &mut Vec<String>| {
        if !cur.trim().is_empty() {
            out.push(std::mem::take(cur));
        } else {
            cur.clear();
        }
    };
    for tok in tokens(&String::from_utf8_lossy(bytes)) {
        match tok {
            Tok::Csi(params, 'm') => faint = faint_after(&params, faint),
            Tok::Csi(params, _) if private(&params) => {}
            Tok::Csi(_, end) if "ABEFHJKfdG".contains(end) => cut(&mut cur, &mut out),
            // A move right stands for spaces.
            Tok::Csi(_, 'C') => cur.push(' '),
            Tok::Line => cut(&mut cur, &mut out),
            Tok::Char(c) if !faint => cur.push(c),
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

/// A CLI says how to stop it only while it works.
fn busy(line: &str) -> bool {
    let l = line.to_lowercase();
    l.contains("esc to interrupt") || l.contains("ctrl+c to stop")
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

/// Whether the terminal is at its input box with nothing typed in it, off the
/// screen as it stands. Whoever types into a thread or archives it asks this
/// first, so a doubt is never `Idle`. The lowest input line is the box: a
/// menu's `❯ 1. Yes` reads as typed. Unknown when no box is on screen, and
/// while the screen says the thread is working.
pub fn prompt_now(tail: &Tail) -> Screen {
    let (rows, cols) = (tail.rows, tail.cols);
    // Too small to hold an input box, or for the emulator to draw on.
    if rows < 3 || cols < 3 {
        return Screen::Unknown;
    }
    let mut term = vt100::Parser::new(rows, cols, 0);
    // One that draws from where the cursor is was at the bottom by now.
    term.process(format!("\x1b[{rows};1H").as_bytes());
    term.process(&without_underline_colours(&tail.data));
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
    let blank = |l: &&String| l.trim().is_empty();
    // Working, by its own word under the box or in the few rows over it.
    let near = lines[..at].iter().rev().filter(|l| !blank(l)).take(3);
    if near.chain(&lines[at..]).any(|l| busy(l)) {
        return Screen::Unknown;
    }
    // The box's mark is at its left edge; a draft's own lines are set in, so a
    // `>` alone further in is the last line of one.
    let row = lines[at].trim_start_matches('│');
    let edge_gap = usize::from(row.len() < lines[at].len());
    if row.chars().take_while(|c| *c == ' ').count() > edge_gap {
        return Screen::Draft;
    }
    // An empty box is one row. More of them are a draft whose first lines are
    // empty, or one scrolled inside the box, words in sight or not.
    let under = &lines[at + 1..];
    let edge = |c: char| c.is_whitespace() || ('\u{2500}'..='\u{259f}').contains(&c);
    let border = |l: &String| !l.starts_with(' ') && l.chars().all(edge) && l.contains(['─', '━']);
    let shade = |r: usize| term.screen().cell(r as u16, 0).map(|c| c.bgcolor());
    // A box whose rows may have been drawn before the read began is empty
    // only with the cursor on its first one, too.
    let elsewhere = usize::from(term.screen().cursor_position().0) != at;
    let more = if shade(at) != Some(vt100::Color::Default) {
        // Codex's box on a terminal that tells its colours: shaded, with no
        // border, and one shaded row to spare under its text.
        let rows = (at + 1..lines.len()).take_while(|r| shade(*r) == shade(at));
        elsewhere || rows.count() != 1 || !blank(&&under[0])
    } else if let Some(rows) = under.iter().position(border) {
        rows > 0
    } else {
        // Its lower edge isn't on screen: anything further down may be its,
        // and with its upper one there, it goes on past the last row.
        let cut_off = at == 0 || border(&lines[at - 1]);
        elsewhere || cut_off || under.iter().any(|l| !blank(&l))
    };
    match state {
        Screen::Idle if more => Screen::Draft,
        s => s,
    }
}

/// Whether `line` is Codex's own word that a limit stopped it, not a reply
/// or a prompt that talks about limits: said outright, from the line's start.
fn says_stopped(line: &str) -> bool {
    let l = line.to_lowercase().replace('’', "'");
    [
        "you've hit your usage limit",
        "you've hit your rate limit",
        "you've reached your usage limit",
        "you've reached your rate limit",
        "usage limit reached",
        "usage limit exceeded",
        "usage limit has been reached",
        "usage limit has been exceeded",
        "quota exceeded",
    ]
    .iter()
    .any(|k| l.starts_with(k))
}

/// The limit a screen shows.
pub struct Limit {
    pub text: String,
    /// In Codex's own words, and not in a reply (`•`), a list or a prompt.
    pub own: bool,
}

/// The limit line, when a CLI's last word on screen was a usage limit (as
/// src/nebula/limits.ts reads Codex's and Cursor's).
pub fn limit_line(bytes: &[u8]) -> Option<Limit> {
    let frags = fragments(bytes);
    let last: Vec<&String> = frags.iter().rev().take(12).collect();
    if last.iter().any(|l| busy(l)) {
        return None;
    }
    last.iter().find(|l| is_limit_text(l)).map(|l| {
        let text = l
            .trim_start_matches(|c: char| c.is_whitespace() || "■⚠✗×•▪-".contains(c))
            .trim()
            .to_string();
        let said = l.trim_start().starts_with(['•', '▪', '-', '>', '›']);
        Limit {
            own: !said && says_stopped(&text),
            text,
        }
    })
}
