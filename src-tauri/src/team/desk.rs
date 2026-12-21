//! What each `observatory team …` does to the mail, for the thread asking:
//! finding who it means, keeping to the limits, and asking the scope guard,
//! for the CLIs whose shells run no hook.

use super::store::{Kind, Link, Message, Store};
use super::{brief, Person, KINDS};

/// How deep teammates go: one a thread starts may start its own, no deeper.
const MAX_DEPTH: i64 = 2;
/// Teammates a thread has at once, not counting the ones done.
const MAX_OPEN: usize = 4;
/// And a whole team, everyone under the thread that started it first.
const MAX_TEAM: usize = 8;
/// Messages two threads send each other in an hour, before they're told to
/// stop and say where it stands: two agents can be polite to each other all
/// night.
const MAX_HOURLY: i64 = 30;
/// A message is text, not a file.
const MAX_BODY: usize = 16 << 10;

type Res<T> = Result<T, String>;

/// The guard's say on a command this thread would run.
pub type Guard<'a> = &'a (dyn Fn(&str) -> Res<()> + Sync);

pub struct Desk<'a> {
    pub store: &'a Store,
    pub people: &'a [Person],
    pub me: &'a Person,
    pub guard: Guard<'a>,
    /// The guard has this thread's limits. One it hasn't heard of yet (just
    /// made, or the app is closed) keeps to its own project.
    pub known: bool,
    pub cmd: &'a str,
    pub at: i64,
}

fn text(body: &str) -> Res<&str> {
    let body = body.trim();
    if body.is_empty() {
        return Err("Say something: the message goes last, in quotes.".into());
    }
    if body.len() > MAX_BODY {
        return Err("That's too long for a message. Write it to a file and send its path.".into());
    }
    Ok(body)
}

impl<'a> Desk<'a> {
    fn person(&self, id: &str) -> Option<&'a Person> {
        self.people.iter().find(|p| p.id == id)
    }

    /// Who `target` means: `starter`, an id, or a name, in this thread's
    /// project first.
    pub fn find(&self, target: &str) -> Res<&'a Person> {
        let t = target.trim();
        if t.eq_ignore_ascii_case("starter") {
            let l = self
                .store
                .link(&self.me.id)?
                .ok_or("No thread started this one, so it has no starter.")?;
            return self
                .person(&l.starter)
                .filter(|p| !p.archived)
                .ok_or_else(|| "The thread that started this one is gone.".into());
        }
        let found = match self.person(t) {
            Some(p) if p.archived => return Err(format!("{} is archived.", p.label())),
            Some(p) => p,
            None => {
                let named: Vec<&Person> = self
                    .people
                    .iter()
                    .filter(|p| !p.archived && p.name.eq_ignore_ascii_case(t))
                    .collect();
                let here: Vec<&Person> = named
                    .iter()
                    .copied()
                    .filter(|p| p.project_id == self.me.project_id)
                    .collect();
                match (here.as_slice(), named.as_slice()) {
                    ([one], _) | ([], [one]) => *one,
                    ([], []) => {
                        return Err(format!(
                            "No thread called {t}. nebula sessions lists them, with their ids."
                        ))
                    }
                    (many, all) => {
                        let many = if many.is_empty() { all } else { many };
                        let ids: Vec<&str> = many.iter().map(|p| p.id.as_str()).collect();
                        return Err(format!(
                            "More than one thread is called {t}. Use an id: {}.",
                            ids.join(", ")
                        ));
                    }
                }
            }
        };
        if found.id == self.me.id {
            return Err("That's this thread.".into());
        }
        if !KINDS.iter().any(|(k, _)| *k == found.kind) {
            return Err(format!(
                "{} runs {}, which can't be told it has mail.",
                found.name, found.kind
            ));
        }
        Ok(found)
    }

    fn within_rate(&self, to: &str) -> Res<()> {
        let sent = self.store.between(&self.me.id, to, self.at - 60 * 60_000)?;
        if sent >= MAX_HOURLY {
            return Err(format!(
                "You two have sent {sent} messages in the last hour, which is the most allowed. Stop here and tell the user where it stands."
            ));
        }
        Ok(())
    }

    /// Word from its starter puts a thread that was done back on the job.
    fn reopen(&self, to: &str) -> Res<()> {
        match self.store.link(to)? {
            Some(l) if l.starter == self.me.id => self.store.set_done(to, None),
            _ => Ok(()),
        }
    }

    /// A message or a question; its number and who it went to.
    pub fn send(&self, kind: Kind, target: &str, body: &str) -> Res<(i64, &'a Person)> {
        let body = text(body)?;
        let to = self.find(target)?;
        let verb = if kind == Kind::Question {
            "ask"
        } else {
            "send"
        };
        if !self.known && to.project_id != self.me.project_id {
            return Err(format!(
                "{} is in {}, another project, and Observatory doesn't have this thread's limits yet. Try again in a minute, or ask the user.",
                to.label(),
                to.project
            ));
        }
        (self.guard)(&format!("observatory team {verb} {} x", to.id))?;
        self.within_rate(&to.id)?;
        let id = self
            .store
            .add(&self.me.id, &to.id, kind, body, None, self.at)?;
        self.reopen(&to.id)?;
        Ok((id, to))
    }

    /// An answer to message `id`, which this thread was sent.
    pub fn reply(&self, id: i64, body: &str) -> Res<(i64, &'a Person)> {
        let body = text(body)?;
        let asked = self
            .store
            .get(id)?
            .filter(|m| m.to == self.me.id)
            .ok_or_else(|| format!("No message {id} was sent to this thread."))?;
        let to = self
            .person(&asked.from)
            .filter(|p| !p.archived)
            .ok_or("The thread that sent it is gone.")?;
        self.within_rate(&to.id)?;
        // Answered from what the pointer or the user said, without a check.
        self.store.mark_read(id, self.at)?;
        let sent = self
            .store
            .add(&self.me.id, &to.id, Kind::Reply, body, Some(id), self.at)?;
        self.reopen(&to.id)?;
        Ok((sent, to))
    }

    /// This thread's task is over: its starter hears how it went.
    pub fn done(&self, body: &str) -> Res<&'a Person> {
        let body = text(body)?;
        let l = self
            .store
            .link(&self.me.id)?
            .ok_or("No thread started this one, so there's no one to tell. Just finish.")?;
        let to = self
            .person(&l.starter)
            .ok_or("The thread that started this one is gone. Just finish.")?;
        if l.done_at.is_some() {
            return Err(format!(
                "You already told {} you're done. Send anything new with team send starter.",
                to.label()
            ));
        }
        self.store
            .add(&self.me.id, &to.id, Kind::Done, body, None, self.at)?;
        self.store.set_done(&self.me.id, Some(self.at))?;
        Ok(to)
    }

    /// The task this thread was started on, as it first came: for a thread
    /// that lost it (a long session cut down to a summary), and for the
    /// sandbox's stand-in CLI, which nebula hands no first prompt.
    pub fn brief(&self) -> Res<String> {
        let l = self
            .store
            .link(&self.me.id)?
            .ok_or("No thread started this one, so it has no brief.")?;
        let task = self
            .store
            .task_for(&self.me.id)?
            .ok_or("Its task is no longer kept.")?;
        let starter = self.person(&l.starter).cloned().unwrap_or(Person {
            id: l.starter.clone(),
            name: "a thread that's gone".into(),
            ..Person::default()
        });
        let here = starter.worktree_id == self.me.worktree_id;
        Ok(brief::task(&starter, here, &task.body, self.cmd))
    }

    /// How deep a thread this one starts would be, when it may start one.
    pub fn may_start(&self) -> Res<i64> {
        let depth = self.store.link(&self.me.id)?.map_or(0, |l| l.depth) + 1;
        if depth > MAX_DEPTH {
            return Err(
                "A thread started by a started thread doesn't start more: ask your starter to."
                    .into(),
            );
        }
        let links = self.store.links()?;
        // At work: not done, not told on as stopped, and still there.
        let open: Vec<&Link> = links
            .iter()
            .filter(|l| l.done_at.is_none() && l.stopped_at.is_none())
            .filter(|l| self.person(&l.worker).is_some_and(|p| !p.archived))
            .collect();
        let mine = open.iter().filter(|l| l.starter == self.me.id).count();
        if mine >= MAX_OPEN {
            return Err(format!(
                "This thread already has {mine} others at work, the most allowed. Wait for one to be done, or give it to one of them (team list)."
            ));
        }
        // The thread everyone here goes back to.
        let first = |id: &str| {
            let mut id = id.to_string();
            for _ in 0..=MAX_DEPTH {
                match links.iter().find(|l| l.worker == id) {
                    Some(l) => id = l.starter.clone(),
                    None => break,
                }
            }
            id
        };
        let top = first(&self.me.id);
        let team = open.iter().filter(|l| first(&l.worker) == top).count();
        if team >= MAX_TEAM {
            return Err(format!(
                "This team already has {team} threads at work, the most allowed. Wait for one to be done."
            ));
        }
        (self.guard)("observatory team start x")?;
        Ok(depth)
    }

    /// The mail, as `check` prints it.
    pub fn printed(&self, mail: &[Message]) -> String {
        // Word from the thread that started this one puts it back on the
        // job: it's told to say when that's dealt with, or it would read as
        // having stopped.
        let starter = self
            .store
            .link(&self.me.id)
            .ok()
            .flatten()
            .map(|l| l.starter);
        mail.iter()
            .map(|m| {
                let mut text = brief::printed(m, self.person(&m.from), self.cmd);
                if m.kind == Kind::Message && starter.as_deref() == Some(m.from.as_str()) {
                    text.push_str(&format!(
                        "\n(From the thread that started you. When you've dealt with it: {} team done \"<what you did>\")",
                        self.cmd
                    ));
                }
                text
            })
            .collect::<Vec<_>>()
            .join("\n\n")
    }

    /// Who this thread works with: its starter, the ones it started, and
    /// anyone it has traded messages with.
    pub fn list(&self) -> Res<String> {
        let links = self.store.links()?;
        let how = |l: &Link| match (l.done_at, l.stopped_at) {
            (Some(_), _) => "done",
            (_, Some(_)) => "stopped without saying it was done",
            _ => "at work",
        };
        let mut rows = Vec::new();
        let mut seen: Vec<&str> = Vec::new();
        for l in &links {
            let (id, what) = if l.worker == self.me.id {
                (&l.starter, "it started you".to_string())
            } else if l.starter == self.me.id {
                (&l.worker, format!("you started it, {}", how(l)))
            } else {
                continue;
            };
            if let Some(p) = self.person(id).filter(|p| !p.archived) {
                rows.push(brief::member(p, &what));
                seen.push(&p.id);
            }
        }
        for id in self.store.correspondents(&self.me.id)? {
            if let Some(p) = self.person(&id).filter(|p| !p.archived) {
                if !seen.contains(&p.id.as_str()) {
                    rows.push(brief::member(p, "you've traded messages"));
                }
            }
        }
        if rows.is_empty() {
            return Ok("This thread works with no one yet.".into());
        }
        Ok(rows.join("\n"))
    }
}
