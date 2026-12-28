//! The thread the assistant names, among this machine's, and the letters its
//! last reply offers. Read strictly: a wrong guess types into a thread.

use crate::assistant::context::Machine;
use crate::assistant::plan::{Thread, World};
use crate::autoclean::reply::prose;

/// A thread a message can go to.
#[derive(Clone, Debug, PartialEq)]
pub struct Target {
    pub id: String,
    pub name: String,
    pub project: String,
    pub kind: String,
    pub status: String,
}

fn words(s: &str) -> Vec<String> {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !matches!(*w, "" | "the" | "a" | "an" | "my" | "thread"))
        .map(String::from)
        .collect()
}

/// Whether every word of `name` is a whole word of `hay`.
fn names(name: &[String], hay: &str) -> bool {
    let hay = words(hay);
    !name.is_empty() && name.iter().all(|w| hay.contains(w))
}

/// The one of this machine's threads that `name` is the id or name of, else
/// has all of its words in its name, else in its name and project; or why
/// there isn't one. `me` is the assistant's own.
pub fn thread(name: &str, w: &World, me: &str, others: &[Machine]) -> Result<Target, String> {
    let name = name.trim();
    let said = words(name);
    let all: Vec<(&Thread, &str)> = w
        .threads
        .iter()
        .filter(|t| !t.archived && t.id != me)
        .map(|t| {
            let tree = w.worktrees.iter().find(|x| x.id == t.worktree_id);
            let project = tree.and_then(|x| w.projects.iter().find(|p| p.id == x.project_id));
            (t, project.map_or("", |p| p.name.as_str()))
        })
        .collect();
    type Fits<'a> = Box<dyn Fn(&(&Thread, &str)) -> bool + 'a>;
    let by: [Fits; 4] = [
        Box::new(|(t, _)| t.id == name),
        Box::new(|(t, _)| !said.is_empty() && words(&t.name) == said),
        Box::new(|(t, _)| names(&said, &t.name)),
        Box::new(|(t, p)| names(&said, &format!("{} {p}", t.name))),
    ];
    let fits = by
        .iter()
        .map(|f| all.iter().filter(|x| f(x)).collect::<Vec<_>>())
        .find(|got| !got.is_empty())
        .unwrap_or_default();
    match fits.as_slice() {
        [(t, project)] => Ok(Target {
            id: t.id.clone(),
            name: t.name.clone(),
            project: project.to_string(),
            kind: t.kind.clone(),
            status: t.status.clone(),
        }),
        [] => Err(elsewhere(name, &said, others)),
        many => {
            let some: Vec<String> = many
                .iter()
                .take(6)
                .map(|(t, p)| format!("{}, in {p} (id {})", t.name, t.id))
                .collect();
            Err(format!(
                "{} fit, so ask which, lettered: {}",
                many.len(),
                some.join("; ")
            ))
        }
    }
}

fn elsewhere(name: &str, said: &[String], others: &[Machine]) -> String {
    for m in others.iter().filter(|m| !m.here) {
        let threads = m.projects.iter().flat_map(|p| &p.threads);
        if let Some(t) = threads.into_iter().find(|t| names(said, &t.name)) {
            return format!(
                "{} is on {}, and you can only write to threads on this machine. Offer to open it instead",
                t.name, m.name
            );
        }
    }
    format!("no thread on this machine is called “{name}”")
}

/// A lettered question of a reply.
#[derive(Clone, Debug, PartialEq)]
pub struct Choice {
    pub n: u32,
    /// Each letter with its words.
    pub options: Vec<(char, String)>,
}

fn numbered(line: &str) -> Option<(u32, &str)> {
    let digits = line.len() - line.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    let rest = line[digits..].strip_prefix(['.', ')'])?;
    Some((line[..digits].parse().ok()?, rest.trim()))
}

/// "A today", "A) today": an option, if `letter` is the one due.
fn option(part: &str, letter: char) -> Option<String> {
    let rest = part.trim().strip_prefix(letter)?;
    let words = rest.strip_prefix([')', '.', ':']).unwrap_or(rest);
    (words.starts_with(char::is_whitespace) || words.is_empty()).then(|| {
        words
            .trim_matches(|c: char| c == '★' || c.is_whitespace())
            .to_string()
    })
}

/// The numbered questions of `reply` that offer letters, A first and in
/// order, as "Reply as cards" writes them: on the question's line, split by
/// "·", or a line each under it.
pub fn choices(reply: &str) -> Vec<Choice> {
    let mut out: Vec<Choice> = Vec::new();
    let mut open = false;
    for line in prose(reply) {
        let raw = line.trim();
        let flat = raw.replace("**", "").replace("__", "");
        let line = flat
            .trim_start_matches(|c: char| matches!(c, '-' | '*' | '•' | '>') || c.is_whitespace());
        if raw.starts_with('#') || (raw.starts_with("**") && raw.ends_with("**") && raw.len() > 6) {
            open = false;
            continue;
        }
        let rest = match numbered(line) {
            Some((n, rest)) => {
                open = true;
                out.push(Choice { n, options: vec![] });
                // Past the question itself.
                rest.rfind("? ").map_or("", |i| &rest[i + 2..])
            }
            None => line,
        };
        let Some(c) = out.last_mut().filter(|_| open) else {
            continue;
        };
        for part in rest.split('·') {
            let due = (b'A' + c.options.len().min(25) as u8) as char;
            if let Some(words) = option(part, due) {
                c.options.push((due, words));
            }
        }
    }
    out.retain(|c| c.options.len() > 1);
    out
}

/// "2 A, 3 B", "2A" or "A": each answer, its question's number when said.
pub fn answers(said: &str) -> Result<Vec<(Option<u32>, char)>, String> {
    let bad = || format!("“{said}” isn't an answer like 2 A, or 2 A, 3 B");
    let mut out = Vec::new();
    let mut n: Option<u32> = None;
    let flat: String = said
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    for word in flat.split_whitespace() {
        let at = word.len() - word.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        let (digits, letter) = word.split_at(at);
        if !digits.is_empty() {
            if n.is_some() {
                return Err(bad());
            }
            n = Some(digits.parse().map_err(|_| bad())?);
        }
        let mut letters = letter.chars();
        match (letters.next(), letters.next()) {
            (None, _) => {}
            (Some(c), None) if c.is_ascii_alphabetic() => {
                out.push((n.take(), c.to_ascii_uppercase()));
            }
            _ => return Err(bad()),
        }
    }
    if out.is_empty() || n.is_some() {
        return Err(bad());
    }
    Ok(out)
}

/// `said` against what `t` asks: what to type, or why it can't go.
pub fn answer(said: &str, asks: &[Choice], who: &str) -> Result<String, String> {
    let open = "Offer to open it instead";
    if asks.is_empty() {
        return Err(format!(
            "{who} isn't asking anything with letters that can be read here. {open}"
        ));
    }
    let numbers: Vec<String> = asks.iter().map(|c| c.n.to_string()).collect();
    let numbers = numbers.join(", ");
    let mut out: Vec<(u32, char)> = Vec::new();
    for (n, letter) in answers(said)? {
        let of: Vec<&Choice> = asks.iter().filter(|c| n.is_none_or(|n| c.n == n)).collect();
        let c = match of.as_slice() {
            [one] => one,
            [] => return Err(format!("{who} has no such question: it asks {numbers}")),
            _ => return Err(format!("which question? {who} asks {numbers}")),
        };
        if !c.options.iter().any(|(l, _)| *l == letter) {
            let has: Vec<String> = c.options.iter().map(|(l, w)| format!("{l} {w}")).collect();
            return Err(format!(
                "question {} has no {letter}: it has {}",
                c.n,
                has.join(" · ")
            ));
        }
        if out.iter().any(|(n, _)| *n == c.n) {
            return Err(format!("question {} is answered twice", c.n));
        }
        out.push((c.n, letter));
    }
    let typed: Vec<String> = out.iter().map(|(n, l)| format!("{n} {l}")).collect();
    Ok(typed.join(", "))
}
