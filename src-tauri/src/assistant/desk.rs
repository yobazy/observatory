//! What this machine's project leads still need from you, for the context
//! file: their QUESTION lines you haven't answered and they haven't settled,
//! or the latest "Needs you" of one that writes none (leadDesk.ts, readDesk(),
//! which the apps' desks go by). A lead's log is followed as it grows, so a
//! question stays through later talk and an answer takes it off at once; after
//! a restart only as much of the log as a transcript keeps is read again.
//! What it asks to merge or archive isn't here: whether that's still to do is
//! GitHub's to say.

use crate::autoclean::{reply::asks_you, word::Word};
use crate::serve::answer::questions_in;
use crate::transcript::{thread_transcript, TranscriptState};
use serde::Deserialize;
use std::collections::HashMap;

/// A lead's thread, and the conversation it's in.
#[derive(Clone, Debug)]
pub struct Lead {
    pub agent: String,
    pub session: String,
    pub kind: String,
}

/// What a lead asks, in one line, and since when (ms).
#[derive(Clone, Debug, PartialEq)]
pub struct Asked {
    pub since: i64,
    pub asks: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
struct Entry {
    n: u64,
    kind: String,
    text: String,
    /// Unix seconds.
    at: i64,
}

#[derive(Clone, Debug, PartialEq)]
struct Question {
    /// Its name in lower case; none for a "Needs you" list.
    name: Option<String>,
    text: String,
    at: i64,
    /// Answered: asked again word for word, it stays so.
    answered: bool,
}

/// One lead's questions so far.
#[derive(Default)]
struct Desk {
    session: String,
    /// The first entry not read yet.
    next: u64,
    /// What's said now answers another thread's `nebula ask`, not you.
    for_thread: bool,
    questions: Vec<Question>,
}

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `NAME: the rest` of a desk line, the name as the desk knows it.
fn named(rest: &str) -> Option<(String, &str)> {
    let (name, said) = rest.split_once(':').unwrap_or((rest, ""));
    let ok = !name.trim().is_empty() && name.chars().count() <= 60 && !name.contains('|');
    ok.then(|| (one_line(name).to_lowercase(), said.trim()))
}

/// A question with its choices: "Keep retrying? A Keep · B Stop". Its why,
/// wait and about, and what each choice does, are for the desk.
fn worded(said: &str) -> String {
    let mut parts = said.split(" | ").map(one_line);
    let text = parts.next().unwrap_or_default();
    let choices: Vec<String> = parts
        .map(|p| p.replace("**", ""))
        .filter(|p| {
            let mut c = p.chars();
            matches!(c.next(), Some('A'..='H')) && c.next().is_some_and(|c| " :.)".contains(c))
        })
        .map(|p| {
            let letter = &p[..1];
            let label = p[1..].trim_start_matches([':', '.', ')', ' ']);
            let label = label.split_once(": ").map_or(label, |(l, _)| l);
            format!("{letter} {}", label.trim_end_matches(':'))
        })
        .collect();
    if choices.len() > 1 {
        format!("{text} {}", choices.join(" · "))
    } else {
        text
    }
}

impl Desk {
    fn read(&mut self, e: &Entry) {
        match e.kind.as_str() {
            "you" => self.you(&e.text),
            "claude" if !self.for_thread => self.lead(&e.text, e.at),
            _ => {}
        }
        self.next = e.n + 1;
    }

    fn you(&mut self, text: &str) {
        self.for_thread = text.contains("[question from session \"")
            && (text.trim_start().starts_with('[')
                || text.trim_start().starts_with("<pasted_content"));
        for line in text.lines() {
            let answered = line
                .strip_prefix("[observatory] the user answered \"")
                .and_then(|l| l.split_once("\": "));
            if let Some((name, _)) = answered {
                let id = one_line(name).to_lowercase();
                for q in &mut self.questions {
                    q.answered |= q.name.as_deref() == Some(&id);
                }
                self.questions
                    .retain(|q| q.name.is_some() || !q.text.to_lowercase().starts_with(&id));
            }
        }
        // Your own words after a list are how such a lead gets its answer.
        let said = text.trim();
        if !said.is_empty() && !said.starts_with("[observatory] ") && !self.for_thread {
            self.questions.retain(|q| q.name.is_some());
        }
    }

    fn lead(&mut self, text: &str, at: i64) {
        let (mut fenced, mut said, mut asked) = (false, false, false);
        for raw in text.lines() {
            let line = raw.trim();
            if line.starts_with("```") || line.starts_with("~~~") {
                fenced = !fenced;
                continue;
            }
            if fenced {
                continue;
            }
            let bare = line.strip_prefix(['-', '*', '•']).unwrap_or(line);
            let line = bare.trim_start();
            if let Some((name, q)) = line.strip_prefix("QUESTION ").and_then(named) {
                if !q.is_empty() {
                    (said, asked) = (true, true);
                    self.ask(name, worded(q), at);
                }
            } else if let Some((name, _)) = line.strip_prefix("SETTLED ").and_then(named) {
                said = true;
                self.questions.retain(|q| q.name.as_deref() != Some(&name));
            } else if line.starts_with("NOW: ") {
                said = true;
            }
        }
        // A list stands until the next one, or the desk's own lines.
        let word = Word {
            reply: text.to_string(),
            ..Word::default()
        };
        let list = !asked && asks_you(&word);
        if said || list {
            self.questions.retain(|q| q.name.is_some());
        }
        if list {
            self.questions.push(Question {
                name: None,
                text: questions_in(text, 200),
                at,
                answered: false,
            });
        }
    }

    fn ask(&mut self, name: String, text: String, at: i64) {
        let was = self
            .questions
            .iter_mut()
            .find(|q| q.name.as_deref() == Some(&name));
        match was {
            Some(q) if q.text == text => {}
            Some(q) => {
                if q.answered {
                    q.at = at;
                }
                (q.text, q.answered) = (text, false);
            }
            None => self.questions.push(Question {
                name: Some(name),
                text,
                at,
                answered: false,
            }),
        }
    }

    fn open(&self) -> Option<Asked> {
        let open: Vec<&Question> = self.questions.iter().filter(|q| !q.answered).collect();
        Some(Asked {
            since: open.iter().map(|q| q.at).min()? * 1000,
            asks: open
                .iter()
                .map(|q| q.text.as_str())
                .collect::<Vec<_>>()
                .join("; "),
        })
    }
}

/// Every lead's desk on this machine, by its thread.
#[derive(Default)]
pub struct Desks {
    logs: TranscriptState,
    desks: HashMap<String, Desk>,
}

impl Desks {
    /// Read what `leads` said since the last look: what each has open.
    pub async fn catch_up(&mut self, leads: Vec<Lead>) -> HashMap<String, Asked> {
        self.desks
            .retain(|id, _| leads.iter().any(|l| l.agent == *id));
        for l in leads {
            let desk = self.desks.entry(l.agent).or_default();
            if desk.session != l.session {
                // Another conversation numbers its entries from the start.
                desk.session = l.session.clone();
                desk.next = 0;
            }
            let from = Some(desk.next);
            let got =
                thread_transcript(l.session, from, Some(l.kind), None, Some(true), &self.logs);
            let said = got.await.ok().flatten();
            let entries = said
                .and_then(|t| serde_json::to_value(t).ok())
                .and_then(|mut t| serde_json::from_value::<Vec<Entry>>(t["entries"].take()).ok());
            for e in entries.unwrap_or_default() {
                if e.n >= desk.next {
                    desk.read(&e);
                }
            }
        }
        self.desks
            .iter()
            .filter_map(|(id, d)| Some((id.clone(), d.open()?)))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What's open after an exchange: "you: …" and "lead: …", a second apart.
    fn open(said: &[(&str, &str)]) -> Option<(i64, String)> {
        let mut d = Desk::default();
        for (i, (kind, text)) in said.iter().enumerate() {
            d.read(&Entry {
                n: i as u64,
                kind: kind.to_string(),
                text: text.to_string(),
                at: i as i64 + 1,
            });
        }
        d.open().map(|a| (a.since, a.asks))
    }

    const CART: &str = "On it.\n- QUESTION Cart retries: Keep retrying? | about: #128 | why: money | A Keep retrying: every minute (my pick) | B Stop: they start over";
    const TONE: &str = "QUESTION Tone: How formal should it be?";

    #[test]
    fn a_question_stays_open_through_later_replies_until_its_answered_or_settled() {
        let cart = "Keep retrying? A Keep retrying · B Stop".to_string();
        assert_eq!(
            open(&[
                ("claude", CART),
                ("you", "how's the login?"),
                ("claude", "Fine.")
            ]),
            Some((1000, cart.clone()))
        );
        assert_eq!(
            open(&[("claude", CART), ("claude", TONE)]),
            Some((1000, format!("{cart}; How formal should it be?")))
        );
        let yes = "[observatory] the user answered \"Cart retries\": A, Keep retrying (your question: Keep retrying?)";
        assert_eq!(open(&[("claude", CART), ("you", yes)]), None);
        // Said again word for word it's still answered; reworded it's asked anew.
        assert_eq!(
            open(&[("claude", CART), ("you", yes), ("claude", CART)]),
            None
        );
        assert_eq!(
            open(&[
                ("claude", CART),
                ("you", yes),
                ("claude", "QUESTION cart  retries: Keep retrying overnight?")
            ]),
            Some((3000, "Keep retrying overnight?".into()))
        );
        assert_eq!(
            open(&[
                ("claude", CART),
                ("claude", "SETTLED Cart retries: fixed in #130")
            ]),
            None
        );
        assert_eq!(
            open(&[("claude", CART), ("claude", "SETTLED Cart retries")]),
            None
        );
        assert_eq!(
            open(&[("claude", "```\nQUESTION X: like this?\n```")]),
            None
        );
    }

    #[test]
    fn a_needs_you_list_counts_until_you_speak_or_the_next_one() {
        let list =
            "**Needs you**\n1. Ship today?  A today · B Monday\n\n🟠 Keep open: waiting on 1";
        assert_eq!(open(&[("claude", list)]).unwrap().1, "Ship today?");
        assert_eq!(open(&[("claude", list), ("you", "1 A")]), None);
        assert!(open(&[("claude", list), ("you", "[observatory] CI passed on #4")]).is_some());
        assert_eq!(
            open(&[("claude", list), ("claude", "NOW: all quiet")]),
            None
        );
    }

    #[test]
    fn what_it_tells_another_thread_isnt_asked_of_you() {
        let ask = "[question from session \"Fix login\"] which page?";
        assert_eq!(open(&[("you", ask), ("claude", TONE)]), None);
    }
}
