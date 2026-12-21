//! A thread's terminal, read from the end of its output ring (nebula's
//! TailOutput). Faint text is left out either way: the input box's
//! placeholder is drawn dim.
//!
//! The input box is read off the screen as the bytes leave it (`Canvas`):
//! Claude Code redraws only what changed, so a draft arrives as a few
//! letters written at a place, far from the `❯` they follow, and only where
//! each write lands says what the box holds. The limit line is read the old
//! way (`fragments`): the text in the order it was written, cut at every
//! cursor move.

use super::context::is_limit_text;
use super::rules::Screen;
use std::collections::BTreeMap;

/// One thing the terminal was sent.
enum Tok {
    Char(char),
    /// `ESC [`, its parameters and its last letter.
    Csi(String, char),
    Cr,
    Lf,
    Back,
    Tab,
    /// `ESC 7` and `ESC 8`: the cursor kept and put back.
    Keep,
    Restore,
    /// `ESC M`: up a line, scrolling at the top.
    ScrollBack,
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
                Some('7') => out.push(Tok::Keep),
                Some('8') => out.push(Tok::Restore),
                Some('M') => out.push(Tok::ScrollBack),
                _ => {}
            },
            '\r' => out.push(Tok::Cr),
            '\n' => out.push(Tok::Lf),
            '\x08' => out.push(Tok::Back),
            '\t' => out.push(Tok::Tab),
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

/// Whether text is faint after `ESC [ params m`. A colour's own numbers
/// aren't codes: the 2 in `38;2;r;g;b` (or `38:2::r:g:b`, or `38;5;2`)
/// dims nothing.
fn faint_after(params: &str, mut faint: bool) -> bool {
    if private(params) {
        return faint;
    }
    let mut codes = params.split(';');
    while let Some(code) = codes.next() {
        // With colons, a code carries its own numbers.
        let (head, alone) = match code.split_once(':') {
            Some((head, _)) => (head, false),
            None => (code, true),
        };
        let n = match head {
            "" => Some(0),
            h => h.parse::<u16>().ok(),
        };
        match n {
            Some(2) => faint = true,
            Some(0 | 22) => faint = false,
            Some(38 | 48 | 58) if alone => match codes.next() {
                Some("2") => drop(codes.nth(2)),
                Some("5") => drop(codes.next()),
                _ => {}
            },
            _ => {}
        }
    }
    faint
}

/// The bytes as fragments of plain text, faint text left out, in the order
/// they were written: every cursor move or erase starts a new one.
pub fn fragments(bytes: &[u8]) -> Vec<String> {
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
            Tok::Cr | Tok::Lf => cut(&mut cur, &mut out),
            Tok::Char(c) if !faint => cur.push(c),
            _ => {}
        }
    }
    cut(&mut cur, &mut out);
    out
}

/// How many columns a character takes. Rough: Claude Code says where it is
/// again after anything a terminal might size differently.
fn width(c: char) -> usize {
    match c as u32 {
        0x300..=0x36f | 0x200b..=0x200f | 0x20d0..=0x20ff | 0xfe00..=0xfe0f => 0,
        0x1100..=0x115f
        | 0x2e80..=0xa4cf
        | 0xac00..=0xd7a3
        | 0xf900..=0xfaff
        | 0xfe30..=0xfe4f
        | 0xff00..=0xff60
        | 0xffe0..=0xffe6
        | 0x1f300..=0x1faff
        | 0x20000..=0x3fffd => 2,
        _ => 1,
    }
}

/// A wide character's second column.
const REST: char = '\0';

/// The screen, drawn as the bytes say. It has no size: the read starts
/// anywhere, so rows count from wherever the cursor was then, and a row
/// stays until something erases or overwrites it, as scrolled-off rows do
/// in a terminal's history.
#[derive(Default)]
struct Canvas {
    /// Each row's cells: the character, and whether it's faint.
    rows: BTreeMap<i64, Vec<(char, bool)>>,
    row: i64,
    col: usize,
    kept: (i64, usize),
    faint: bool,
    /// The row that is the screen's first, once a row was named by number.
    top: Option<i64>,
    /// Lines were moved in a way this doesn't follow (a scroll region, lines
    /// put in or taken out): what it drew can't be trusted.
    lost: bool,
    /// The main screen, while the other one (`?1049h`) is up.
    main: Option<Box<Canvas>>,
}

fn first(params: &str) -> i64 {
    let n = params.split([';', ':']).next().and_then(|n| n.parse().ok());
    n.filter(|n| *n > 0).unwrap_or(1)
}

impl Canvas {
    fn put(&mut self, c: char) {
        let w = width(c);
        if w == 0 {
            return;
        }
        let line = self.rows.entry(self.row).or_default();
        if line.len() < self.col + w {
            line.resize(self.col + w, (' ', false));
        }
        line[self.col] = (c, self.faint);
        if w == 2 {
            line[self.col + 1] = (REST, self.faint);
        }
        self.col += w;
    }

    /// A row named by its number on the screen. Nothing drawn before the
    /// first one can be placed against it, so that goes.
    fn go_to_row(&mut self, n: i64) {
        if self.top.is_none() {
            self.rows.clear();
            self.top = Some(0);
        }
        self.row = self.top.unwrap_or(0) + n - 1;
    }

    fn erase_line(&mut self, how: &str) {
        match how {
            "" | "0" => {
                if let Some(line) = self.rows.get_mut(&self.row) {
                    line.truncate(self.col);
                }
            }
            "1" => {
                if let Some(line) = self.rows.get_mut(&self.row) {
                    for cell in line.iter_mut().take(self.col + 1) {
                        *cell = (' ', false);
                    }
                }
            }
            "2" => drop(self.rows.remove(&self.row)),
            _ => {}
        }
    }

    fn csi(&mut self, params: &str, end: char) {
        if end == 'm' {
            self.faint = faint_after(params, self.faint);
            return;
        }
        if private(params) {
            // The other screen: a view over this one, which comes back.
            let other = params
                .strip_prefix('?')
                .is_some_and(|p| p.split(';').any(|m| matches!(m, "47" | "1047" | "1049")));
            if other && end == 'h' && self.main.is_none() {
                let main = std::mem::take(self);
                self.main = Some(Box::new(main));
                self.top = Some(0);
            } else if other && end == 'l' {
                if let Some(main) = self.main.take() {
                    *self = *main;
                }
            }
            return;
        }
        let n = first(params);
        match end {
            'A' => self.row -= n,
            'B' => self.row += n,
            'C' => self.col += n as usize,
            'D' => self.col = self.col.saturating_sub(n as usize),
            'E' => (self.row, self.col) = (self.row + n, 0),
            'F' => (self.row, self.col) = (self.row - n, 0),
            'G' | '`' => self.col = n as usize - 1,
            'd' => self.go_to_row(n),
            'H' | 'f' => {
                self.go_to_row(n);
                let col = params.split(';').nth(1).unwrap_or("");
                self.col = first(col) as usize - 1;
            }
            'K' => self.erase_line(params),
            'J' => match params {
                "" | "0" => {
                    self.erase_line("0");
                    self.rows.split_off(&(self.row + 1));
                }
                "1" => {
                    self.rows = self.rows.split_off(&self.row);
                    self.erase_line("1");
                }
                // The whole screen: a fresh start.
                "2" => {
                    self.rows.clear();
                    self.top = None;
                    self.lost = false;
                }
                _ => {}
            },
            's' => self.kept = (self.row, self.col),
            'u' => (self.row, self.col) = self.kept,
            'r' if !params.is_empty() => self.lost = true,
            'L' | 'M' | 'S' | 'T' => self.lost = true,
            _ => {}
        }
    }

    fn draw(&mut self, tok: Tok) {
        match tok {
            Tok::Char(c) => self.put(c),
            Tok::Csi(params, end) => self.csi(&params, end),
            Tok::Cr => self.col = 0,
            Tok::Lf => self.row += 1,
            Tok::Back => self.col = self.col.saturating_sub(1),
            Tok::Tab => self.col = (self.col / 8 + 1) * 8,
            Tok::Keep => self.kept = (self.row, self.col),
            Tok::Restore => (self.row, self.col) = self.kept,
            Tok::ScrollBack => self.lost = true,
        }
    }
}

/// The screen's rows from the top, faint text left out. None when the bytes
/// moved lines in a way that isn't followed here.
pub fn rows(bytes: &[u8]) -> Option<Vec<String>> {
    let mut canvas = Canvas::default();
    for tok in tokens(&String::from_utf8_lossy(bytes)) {
        canvas.draw(tok);
    }
    if canvas.lost {
        return None;
    }
    let text = |line: &Vec<(char, bool)>| {
        let shown = line.iter().filter(|(c, faint)| !faint && *c != REST);
        shown.map(|(c, _)| *c).collect::<String>()
    };
    Some(canvas.rows.values().map(text).collect())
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

/// What the input box holds, from the screen's lines read upwards (or
/// what was written, newest first), and how far up the box was.
fn box_of(lines: &[&String]) -> Option<(usize, Screen)> {
    let (at, input) = lines
        .iter()
        .enumerate()
        .find_map(|(i, l)| Some((i, input_of(l)?)))?;
    let typed = input
        .trim_end()
        .trim_end_matches('│')
        .trim_matches(|c: char| c.is_whitespace());
    let state = if typed.is_empty() {
        Screen::Idle
    } else {
        Screen::Draft
    };
    Some((at, state))
}

/// Whether the terminal is at its input box with nothing typed in it. The
/// lowest input line on the screen is the box: a menu's `❯ 1. Yes` and a
/// prompt already sent (`❯ fix the footer`, further up) read as typed.
/// Unknown whenever the bytes don't show the box itself being drawn, and
/// while the screen says the thread is working, whatever its box holds.
pub fn prompt_state(bytes: &[u8]) -> Screen {
    let Some(rows) = rows(bytes) else {
        return Screen::Unknown;
    };
    let shown: Vec<&String> = rows
        .iter()
        .rev()
        .filter(|l| !l.trim().is_empty())
        .take(40)
        .collect();
    match box_of(&shown) {
        // Under the box, and the few rows over it where the spinner is.
        Some((at, _)) if shown.iter().take(at + 4).any(|l| busy(l)) => Screen::Unknown,
        Some((_, state)) => state,
        None => Screen::Unknown,
    }
}

/// The same for Codex, which names every row by number, draws its `›` once
/// and moves its history with a scroll region: most reads don't hold the
/// box on a screen that can be followed. Then it's the last input line
/// written, as it always was here, and that can't see a draft: Codex writes
/// the letters at their place, without the `›`.
pub fn codex_prompt_state(bytes: &[u8]) -> Screen {
    match prompt_state(bytes) {
        Screen::Unknown => {
            let frags = fragments(bytes);
            let last: Vec<&String> = frags.iter().rev().take(40).collect();
            box_of(&last).map_or(Screen::Unknown, |(_, state)| state)
        }
        seen => seen,
    }
}

/// The limit line, when a CLI's last word on screen was a usage limit (as
/// src/nebula/limits.ts reads Codex's and Cursor's).
pub fn limit_line(bytes: &[u8]) -> Option<String> {
    let frags = fragments(bytes);
    let last: Vec<&String> = frags.iter().rev().take(12).collect();
    if last.iter().any(|l| busy(l)) {
        return None;
    }
    last.iter().find(|l| is_limit_text(l)).map(|l| {
        l.trim_start_matches(|c: char| c.is_whitespace() || "■⚠✗×•▪-".contains(c))
            .trim()
            .to_string()
    })
}
