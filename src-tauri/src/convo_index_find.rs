//! The searching half of `convo_index.rs`: what the index has for a query,
//! as typed and then by its words, within a scope.

use rusqlite::Connection;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Instant;

use super::super::said::excerpt;
use super::super::{matcher, under, Found, Hit, Scope, MAX_LIMIT, PER_LOG};
use super::{built, open, text};

/// The shortest text the trigram table can look up. The sidebar's filter
/// asks from here up (SidebarFound.tsx), so it never falls back to a scan.
const MIN_CHARS: usize = 3;

/// `s` as one FTS5 string.
fn quoted(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

/// Where `query` was said: as typed first, then what has all its words,
/// each newest first. None when the index can't say: it's off, still being
/// built, or the query is too short for it.
pub(super) fn find(
    db: &Path,
    query: &str,
    scope: &Scope,
    limit: usize,
) -> Result<Option<Found>, String> {
    let started = Instant::now();
    let words: Vec<&str> = query.split_whitespace().collect();
    let phrase = words.join(" ");
    let long: Vec<&str> = words
        .iter()
        .copied()
        .filter(|w| w.chars().count() >= MIN_CHARS)
        .collect();
    if phrase.chars().count() < MIN_CHARS {
        return Ok(None);
    }
    let Some(mut c) = open(db)? else {
        return Ok(None);
    };
    // One moment of it throughout, whatever a pass adds meanwhile.
    let c = c.transaction().map_err(text)?;
    if !built(&c).map_err(text)? {
        return Ok(None);
    }
    let mut run = Walk {
        scope,
        limit: limit.clamp(1, MAX_LIMIT),
        // One thread asked for: every match in it, up to the cap.
        per_log: if scope.sessions.is_some() && scope.cwds.is_none() {
            limit.clamp(1, MAX_LIMIT)
        } else {
            PER_LOG
        },
        seen: HashSet::new(),
        in_log: HashMap::new(),
        out: Found::default(),
    };
    run.walk(&c, &quoted(&phrase), &[], &phrase, false)?;
    if words.len() > 1 && !long.is_empty() && !run.out.more {
        let all: Vec<String> = long.iter().map(|w| quoted(w)).collect();
        // The longest word says the most about where it matched.
        let show = long
            .iter()
            .max_by_key(|w| w.chars().count())
            .unwrap_or(&long[0]);
        run.walk(&c, &all.join(" AND "), &words, show, true)?;
    }
    let mut out = run.out;
    let mut q = c.prepare("SELECT session, cwd FROM log").map_err(text)?;
    let rows = q
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(text)?;
    out.logs = rows
        .flatten()
        .filter(|(session, cwd)| in_scope(scope, session, cwd))
        .count();
    out.searched = out.logs;
    out.indexed = true;
    out.ms = started.elapsed().as_millis() as u64;
    Ok(Some(out))
}

fn in_scope(scope: &Scope, session: &str, cwd: &str) -> bool {
    scope.all() || scope.has(session) || scope.cwds.as_ref().is_some_and(|d| under(cwd, d))
}

struct Walk<'a> {
    scope: &'a Scope,
    limit: usize,
    per_log: usize,
    seen: HashSet<i64>,
    in_log: HashMap<i64, usize>,
    out: Found,
}

impl Walk<'_> {
    /// Add what matches `fts`, newest first, until there's enough. `words`
    /// all have to be there too (the table can't look up the short ones), and
    /// `show` is the match marked.
    fn walk(
        &mut self,
        c: &Connection,
        fts: &str,
        words: &[&str],
        show: &str,
        loose: bool,
    ) -> Result<(), String> {
        let mark = matcher(show)?;
        let short: Vec<_> = words
            .iter()
            .filter(|w| w.chars().count() < MIN_CHARS)
            .map(|w| matcher(w))
            .collect::<Result<_, _>>()?;
        let mut q = c
            .prepare(
                "SELECT s.id, s.log_id, s.cwd, l.session, l.cwd FROM said_fts
                 JOIN said s ON s.id = said_fts.rowid JOIN log l ON l.id = s.log_id
                 WHERE said_fts MATCH ?1 ORDER BY s.at DESC",
            )
            .map_err(text)?;
        let mut full = c
            .prepare(
                "SELECT l.source, s.at, s.you, s.text, l.first_prompt FROM said s
                 JOIN log l ON l.id = s.log_id WHERE s.id = ?1",
            )
            .map_err(text)?;
        let mut rows = q.query([fts]).map_err(text)?;
        while let Some(r) = rows.next().map_err(text)? {
            let (id, log): (i64, i64) = (r.get(0).map_err(text)?, r.get(1).map_err(text)?);
            let own: Option<String> = r.get(2).map_err(text)?;
            let session: String = r.get(3).map_err(text)?;
            let started: String = r.get(4).map_err(text)?;
            let cwd = own.unwrap_or(started);
            if self.in_log.get(&log).is_some_and(|n| *n >= self.per_log)
                || !in_scope(self.scope, &session, &cwd)
                || self.seen.contains(&id)
            {
                continue;
            }
            let (source, at, you, said, first_prompt): (String, i64, bool, String, Option<String>) =
                full.query_row([id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                })
                .map_err(text)?;
            if short.iter().any(|m| excerpt(&said, m).is_none()) {
                continue;
            }
            let Some((before, matched, after)) = excerpt(&said, &mark) else {
                continue;
            };
            if self.out.hits.len() >= self.limit {
                self.out.more = true;
                break;
            }
            self.seen.insert(id);
            *self.in_log.entry(log).or_default() += 1;
            self.out.hits.push(Hit {
                source: if source == "codex" { "codex" } else { "claude" },
                session,
                cwd,
                at,
                role: if you { "you" } else { "agent" },
                before,
                matched,
                after,
                first_prompt,
                loose,
            });
        }
        Ok(())
    }
}
