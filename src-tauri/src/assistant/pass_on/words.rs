//! Whether a message of yours asks for its words to be passed on, and to
//! whom. No guessing at meaning: it must open "tell", "ask" or "message", then
//! a thread's or lead's own name, then a word such as "to" or "that" (or a
//! colon), and the name must fit exactly one. Anything else isn't an ask, and
//! nothing goes. Pure.

use crate::assistant::context::{self, Machine, TOP_LEAD};
use crate::assistant::plan::World;
use std::path::Path;

/// Longer is something to read, not to pass on.
const MOST: usize = 1000;

/// Someone your words could go to.
#[derive(Clone, Debug, PartialEq)]
pub struct Who {
    /// Its thread here; none for one on another machine, which this serve
    /// can't type into.
    pub id: Option<String>,
    /// What to call it: "storefront's lead", or the thread's name.
    pub label: String,
    /// The machine it's on, when that's another.
    pub on: Option<String>,
    names: Vec<Vec<String>>,
    lead: bool,
}

/// A thread your message names and asks to be told.
#[derive(Clone, Debug, PartialEq)]
pub struct Order {
    pub to: String,
    pub label: String,
    /// Your message, as you wrote it.
    pub words: String,
}

struct Word {
    norm: String,
    from: usize,
    to: usize,
}

/// The words of `s`, in lower case and without apostrophes: "Storefront's"
/// is `storefronts`, "fix-login" two words.
fn words(s: &str) -> Vec<Word> {
    let mut out: Vec<Word> = Vec::new();
    let mut open = false;
    for (i, c) in s.char_indices() {
        if c.is_alphanumeric() {
            if !open {
                out.push(Word {
                    norm: String::new(),
                    from: i,
                    to: i,
                });
                open = true;
            }
            let w = out.last_mut().expect("just pushed");
            w.norm.extend(c.to_lowercase());
            w.to = i + c.len_utf8();
        } else if !(open && matches!(c, '\'' | '’')) {
            open = false;
        }
    }
    out
}

fn norms(s: &str) -> Vec<String> {
    words(s).into_iter().map(|w| w.norm).collect()
}

fn lead(id: Option<String>, project: Option<&str>, on: Option<String>) -> Who {
    let (label, names) = match project {
        Some(p) => (
            format!("{p}'s lead"),
            vec![
                norms(&format!("{p}'s lead")),
                norms(&format!("{p} lead")),
                norms(&format!("lead {p}")),
            ],
        ),
        None => (
            TOP_LEAD.to_string(),
            vec![norms(TOP_LEAD), norms("top lead")],
        ),
    };
    Who {
        id,
        label,
        on,
        names,
        lead: true,
    }
}

/// Everyone a message could name: this machine's threads and leads, by name
/// or by a branch only one of them is on, and the other machines' as far as
/// they're known, so one there is never taken for one here.
pub fn everyone(w: &World, folder: &Path, others: &[Machine]) -> Vec<Who> {
    let mut all: Vec<Who> = context::leads(w, folder)
        .into_iter()
        .map(|(p, _, a)| {
            let of = (!context::is_top(a)).then_some(p.name.as_str());
            lead(Some(a.id.clone()), of, None)
        })
        .collect();
    let listed = context::listed(w, folder);
    for (_, t, a) in &listed {
        let mut names = vec![norms(&a.name)];
        let alone = listed.iter().filter(|(_, o, _)| o.id == t.id).count() == 1;
        if !t.is_main && alone {
            names.push(norms(&t.branch));
        }
        all.push(Who {
            id: Some(a.id.clone()),
            label: a.name.clone(),
            on: None,
            names,
            lead: false,
        });
    }
    for m in others {
        for p in &m.projects {
            for t in &p.threads {
                let on = Some(m.name.clone());
                all.push(if t.lead {
                    lead(None, (t.name != TOP_LEAD).then_some(p.name.as_str()), on)
                } else {
                    Who {
                        id: None,
                        label: t.name.clone(),
                        on,
                        names: vec![norms(&t.name)],
                        lead: false,
                    }
                });
            }
        }
    }
    all
}

/// After the name, one of these starts what they're to be told: a name that
/// goes on ("Fix login flow") isn't taken for a shorter one.
const THEN: &[&str] = &[
    "to", "that", "not", "if", "whether", "what", "whats", "when", "why", "how", "who", "where",
    "which", "about", "for",
];
/// "Tell me what…" is for the assistant, whatever a thread is called.
const NOT_NAMES: &[&str] = &[
    "me",
    "us",
    "myself",
    "you",
    "yourself",
    "him",
    "her",
    "them",
    "it",
    "everyone",
    "everybody",
    "anyone",
    "someone",
];
const OPENS: &[&[&str]] = &[
    &["can", "you", "please"],
    &["could", "you", "please"],
    &["can", "you"],
    &["could", "you"],
    &["please"],
];

const HOW: &str = "it has to open \"Tell\" or \"Ask\", then a thread's or lead's name as it's listed, then \"to\", \"that\" or a colon";

/// Where the rest starts, when `at` on names `who` and goes on to what
/// they're to be told.
fn after_name(said: &str, w: &[Word], at: usize, who: &Who) -> Option<usize> {
    let is = |i: usize, s: &str| w.get(i).is_some_and(|x| x.norm == s);
    let at = at + usize::from(is(at, "the"));
    let fits = |name: &Vec<String>| -> Option<usize> {
        if name.is_empty() || !name.iter().enumerate().all(|(i, n)| is(at + i, n)) {
            return None;
        }
        let mut end = at + name.len();
        let kind = !who.lead && ["thread", "task", "agent"].iter().any(|k| is(end, k));
        // One word alone is too easily a word of yours.
        if !who.lead && name.len() == 1 && !kind {
            return None;
        }
        end += usize::from(kind);
        let next = w.get(end)?;
        let gap = said[w[end - 1].to..next.from].trim();
        let goes_on = gap == ":" || ((gap.is_empty() || gap == ",") && THEN.contains(&&*next.norm));
        // Its name and what comes before it are one run of words.
        let run = &said[w[0].from..w[end - 1].to];
        (goes_on && !run.contains(['.', '!', '?', ':', ';', '\n'])).then_some(end)
    };
    who.names.iter().filter_map(fits).max()
}

/// What `said` asks to be passed on, or why it isn't that.
pub fn order(said: &str, everyone: &[Who]) -> Result<Order, String> {
    let said = said.trim();
    if said.chars().any(char::is_control) || said.chars().count() > MOST {
        return Err("your message has several lines or is long, and only a short one of a single line is passed on".into());
    }
    let w = words(said);
    let opening = OPENS
        .iter()
        .find(|o| {
            o.iter()
                .enumerate()
                .all(|(i, s)| w.get(i).is_some_and(|x| x.norm == *s))
        })
        .map_or(0, |o| o.len());
    let verb = w.get(opening).map_or("", |x| x.norm.as_str());
    let name = w.get(opening + 1).map_or("", |x| x.norm.as_str());
    if w.first().is_none_or(|x| x.from != 0)
        || !["tell", "ask", "message"].contains(&verb)
        || NOT_NAMES.contains(&name)
        || THEN.contains(&name)
    {
        return Err(format!("your message doesn't ask for that: {HOW}"));
    }
    let named: Vec<(&Who, usize)> = everyone
        .iter()
        .filter_map(|who| Some((who, after_name(said, &w, opening + 1, who)?)))
        .collect();
    let (who, rest) = match named.as_slice() {
        [] => return Err(format!("your message names no thread or lead: {HOW}")),
        [one] => *one,
        many => {
            let at = |(who, _): &(&Who, usize)| match &who.on {
                Some(m) => format!("{} on {m}", who.label),
                None => who.label.clone(),
            };
            let all: Vec<String> = many.iter().take(4).map(at).collect();
            return Err(format!("the name fits more than one: {}", all.join(", ")));
        }
    };
    let Some(to) = who.id.clone() else {
        let on = who.on.as_deref().unwrap_or("another machine");
        return Err(format!(
            "{} is on {on}, and only this machine's threads can be reached from here",
            who.label
        ));
    };
    // "Tell garden's lead: A" is a pick, which only you make, in its chat.
    let told = w[rest..]
        .iter()
        .skip(usize::from(THEN.contains(&&*w[rest].norm)));
    if told.clone().all(|x| {
        x.norm.chars().count() == 1 || x.norm.chars().all(char::is_numeric) || x.norm == "and"
    }) {
        return Err("it's only a pick, and those are yours to make in its own chat".into());
    }
    Ok(Order {
        to,
        label: who.label.clone(),
        words: said.to_string(),
    })
}
