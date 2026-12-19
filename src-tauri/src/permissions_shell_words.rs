//! What a word in a command names (permissions_shell.rs): its expansions
//! filled in (`~`, `$HOME`, `$PWD`, `$(pwd)`, the checkout's top, variables
//! set earlier in the line, brace lists), links followed, and checked as a
//! path that's named or written.

use super::super::app::only_read;
use super::super::lex::Word;
use super::super::places::{glob_meets, sensitive, GUARDED, SECRETS};
use super::super::{checkout_of, follow, Call, Place};
use super::{assignment, Cand, Use, Walk};
use crate::scope_guard::app_pattern;
use std::path::{Path, PathBuf};

impl Walk<'_> {
    /// What a variable was last set to in the line.
    pub(super) fn var(&self, name: &str) -> Option<String> {
        self.vars
            .iter()
            .rev()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
    }

    /// `text` with what can be told filled in, once per folder it may be
    /// read from: `~`, `$HOME`, `$USER`, `$PWD`, `$(pwd)`, the checkout's top
    /// (`$(git rev-parse --show-toplevel)`) and variables set in the line.
    pub(super) fn fill(&self, text: &str, cwd: &Path) -> Vec<String> {
        if !text.contains(['$', '{']) && !text.starts_with('~') {
            return vec![text.to_string()];
        }
        let mut outs = Vec::new();
        for home in &self.homes {
            let user = home
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let top = checkout_of(cwd).map_or_else(|| cwd.to_path_buf(), |(t, _)| t);
            let mut t = text.to_string();
            if t.starts_with("~-") || t.starts_with("~+") {
                t = format!("$OLDPWD{}", &t[2..]);
            } else if t == "~" || t.starts_with("~/") {
                t = format!("{}{}", home.display(), &t[1..]);
            } else if let Some(rest) = t.strip_prefix('~') {
                let (who, tail) = rest.split_once('/').map_or((rest, ""), |(w, r)| (w, r));
                let dir = home.parent().unwrap_or(home).join(who);
                t = format!("{}/{tail}", dir.display());
            }
            let mut known: Vec<(String, String)> = vec![
                (
                    "$(git rev-parse --show-toplevel)".into(),
                    top.display().to_string(),
                ),
                ("$(pwd)".into(), cwd.display().to_string()),
                ("${PWD}".into(), cwd.display().to_string()),
                ("$PWD".into(), cwd.display().to_string()),
                ("${HOME}".into(), home.display().to_string()),
                ("$HOME".into(), home.display().to_string()),
                ("${USER}".into(), user.clone()),
                ("$USER".into(), user.clone()),
                ("$LOGNAME".into(), user),
            ];
            for (k, v) in self.vars.iter().rev() {
                known.push((format!("${{{k}}}"), v.clone()));
                known.push((format!("${k}"), v.clone()));
            }
            for (k, v) in known {
                if t.contains(&k) {
                    t = t.replace(&k, &v);
                }
            }
            outs.extend(braces(&t));
        }
        outs.sort();
        outs.dedup();
        outs
    }

    /// What `w` can stand for, from each folder the command may run in.
    pub(super) fn cands(&self, w: &Word) -> Vec<(PathBuf, Cand)> {
        let mut out = Vec::new();
        for cwd in &self.cwds {
            for t in self.fill(&w.text, cwd) {
                let cand = if t.contains('$') {
                    let after = t.rsplit_once('$').map_or(t.as_str(), |(_, a)| a);
                    let tail = after.split_once('/').map_or("", |(_, r)| r);
                    Cand::Unknown(tail.to_string())
                } else if w.glob && t.contains(['*', '?', '[']) {
                    Cand::Pattern(self.resolve_pattern(cwd, &t))
                } else {
                    Cand::Exact(follow(&cwd.join(&t), &self.links))
                };
                out.push((cwd.clone(), cand));
            }
        }
        out
    }

    /// A glob's path: its plain folders followed, the rest kept as written.
    pub(super) fn resolve_pattern(&self, cwd: &Path, t: &str) -> PathBuf {
        let p = cwd.join(t);
        let comps: Vec<_> = p.components().collect();
        let plain = comps
            .iter()
            .take_while(|c| !c.as_os_str().to_string_lossy().contains(['*', '?', '[']))
            .count();
        let head: PathBuf = comps[..plain].iter().collect();
        let mut out = follow(&head, &self.links);
        out.extend(comps[plain..].iter());
        out
    }

    /// Whether `p` is in the checkout or a temp folder.
    pub(super) fn inside(&self, p: &Path) -> bool {
        matches!(self.check.place(p), Place::Project | Place::Temp)
    }

    /// Whether `p` is a guarded or refused place, or a folder above one.
    pub(super) fn above_guarded(&self, p: &Path) -> bool {
        let own = self.check.own();
        self.check.guarded(p)
            || sensitive(&self.check.home, own)
                .iter()
                .any(|s| s.starts_with(p))
            || p.file_name().is_some_and(|n| n == ".claude")
            || p.join(".claude/settings.local.json").exists()
    }

    /// Check one word as a path used `how`; the exact paths it names.
    pub(super) fn path(&mut self, w: &Word, how: Use) -> Result<Vec<PathBuf>, String> {
        let mut exact = Vec::new();
        if self.check.late() {
            return Err("Run free took too long to read this command, so it refuses it.".into());
        }
        for cwd in self.been.iter().filter(|d| !self.cwds.contains(d)) {
            for t in self.fill(&w.text, cwd) {
                let p = follow(&cwd.join(&t), &self.links);
                let library = self.check.home.join("Library");
                let globbed =
                    w.glob && glob_meets(&self.resolve_pattern(cwd, &t), &library) == Some(true);
                if globbed || self.check.place(&p) == Place::Library {
                    return Err(format!("{} can be in ~/Library.", p.display()));
                }
            }
        }
        for (_, cand) in self.cands(w) {
            match cand {
                Cand::Exact(p) => {
                    let place = self.check.place(&p);
                    if let Some(Call::Deny(why)) = self.check.refused(&p, &place) {
                        return Err(why);
                    }
                    exact.push(p.clone());
                    if place == Place::App {
                        if how == Use::Written {
                            return Err(only_read(&p));
                        }
                        self.app.push(p);
                        self.app_named = true;
                        continue;
                    }
                    if place == Place::WhatsApp || self.check.only_library {
                        continue;
                    }
                    if self.check.guarded(&p) {
                        return Err(format!(
                            "{} runs code or sets Claude's own rules, so Run free doesn't run commands that name it. Read it with the Read tool.",
                            p.display()
                        ));
                    }
                    if how == Use::Written && self.above_guarded(&p) {
                        return Err(format!(
                            "Run free doesn't write over {}: it holds files that run code or set Claude's own rules.",
                            p.display()
                        ));
                    }
                }
                Cand::Pattern(p) if app_pattern(&self.check.home, &p) => {
                    if how == Use::Written {
                        return Err(only_read(&p));
                    }
                    self.app.push(p);
                    self.app_named = true;
                }
                Cand::Pattern(p) => {
                    self.head(&p)?;
                    let places = if self.check.only_library {
                        vec![self.check.home.join("Library")]
                    } else {
                        sensitive(&self.check.home, self.check.own())
                    };
                    for s in places {
                        match glob_meets(&p, &s) {
                            Some(true) => {
                                return Err(format!(
                                    "{} can match {}, which Run free never touches.",
                                    p.display(),
                                    s.display()
                                ))
                            }
                            Some(false) if how == Use::Written => {
                                return Err(format!(
                                    "{} can write over {}, which Run free never touches.",
                                    p.display(),
                                    s.display()
                                ))
                            }
                            _ => {}
                        }
                    }
                    if how == Use::Written && !self.check.only_library && !self.inside(&p) {
                        self.asks(format!(
                            "Run free can't tell what {} names outside the checkout, so it asks.",
                            p.display()
                        ));
                    }
                }
                Cand::Unknown(tail) => {
                    self.known_head(w)?;
                    if !w.text.contains("<<")
                        && tail.split('/').any(|c| c.eq_ignore_ascii_case(APP_FOLDER))
                    {
                        return Err(format!("`{}` can reach Observatory's keys.", w.text));
                    }
                    if self.check.only_library {
                        continue;
                    }
                    if let Some(name) = names_sensitive(&tail) {
                        return Err(format!(
                            "`{}` can reach {name}, which Run free never touches.",
                            w.text
                        ));
                    }
                    if how == Use::Written {
                        self.asks(format!(
                            "Run free can't tell where `{}` leads, so it asks.",
                            w.text
                        ));
                    }
                }
            }
        }
        Ok(exact)
    }

    /// A glob's plain folders, which hold whatever it matches.
    fn head(&self, pattern: &Path) -> Result<(), String> {
        let head: PathBuf = pattern
            .components()
            .take_while(|c| !c.as_os_str().to_string_lossy().contains(['*', '?', '[']))
            .collect();
        match self.check.refused(&head, &self.check.place(&head)) {
            Some(Call::Deny(why)) => Err(why),
            _ => Ok(()),
        }
    }

    /// The same for a word with a part that can't be told: the folders
    /// before it (`~/Library/x/$F`).
    fn known_head(&mut self, w: &Word) -> Result<(), String> {
        for cwd in self.cwds.clone() {
            for t in self.fill(&w.text, &cwd) {
                let known = t.split('$').next().unwrap_or_default();
                let Some((dir, _)) = known.rsplit_once('/') else {
                    continue;
                };
                let p = follow(&cwd.join(format!("{dir}/")), &self.links);
                let place = self.check.place(&p);
                if let Some(Call::Deny(why)) = self.check.refused(&p, &place) {
                    return Err(why);
                }
                if place == Place::App {
                    self.app.push(p);
                    self.app_named = true;
                }
            }
        }
        Ok(())
    }

    /// The words a command names as paths: every word but flags, the value
    /// of `--opt=x` and `X=x`, and a short flag's attached path (`-o/x`).
    pub(super) fn named(words: &[Word]) -> Vec<Word> {
        let mut out = Vec::new();
        for w in words {
            let t = &w.text;
            let text = if let Some(rest) = t
                .strip_prefix('-')
                .filter(|_| t.len() > 2 && !t.starts_with("--"))
            {
                match rest.chars().nth(1) {
                    Some('/' | '~' | '$' | '.') => rest.chars().skip(1).collect(),
                    // After other flags: `-cC/x`, `-uo~/x`.
                    _ => match rest.find(['/', '~']) {
                        Some(i) if !rest.contains('*') => rest[i..].to_string(),
                        _ => continue,
                    },
                }
            } else if t.starts_with('-') || assignment(t).is_some() {
                match t.split_once('=') {
                    Some((_, v)) => v.to_string(),
                    None => continue,
                }
            } else {
                t.clone()
            };
            // curl's `@file`, `f=@file` and `file://`.
            let text = match text.split_once('@') {
                Some((before, f)) if before.is_empty() || before.ends_with('=') => f.to_string(),
                _ => text,
            };
            let text = text
                .strip_prefix("file://")
                .map_or(text.clone(), str::to_string);
            if text.is_empty() || text.contains("://") {
                continue;
            }
            out.push(Word { text, ..w.clone() });
        }
        out
    }
}

/// The app's folder in `~/Library`, which has its keys beside its logs.
const APP_FOLDER: &str = "dev.bazil.observatory";

/// A single-level brace list expanded (`~/{.ssh,x}` → both), at most 32, and
/// as written too when there are more.
pub(super) fn braces(t: &str) -> Vec<String> {
    let (Some(open), Some(close)) = (t.find('{'), t.find('}')) else {
        return vec![t.to_string()];
    };
    if close < open || !t[open..close].contains(',') {
        return vec![t.to_string()];
    }
    let (head, tail) = (&t[..open], &t[close + 1..]);
    let mut out: Vec<String> = t[open + 1..close]
        .split(',')
        .take(33)
        .flat_map(|alt| braces(&format!("{head}{alt}{tail}")))
        .take(33)
        .collect();
    if out.len() > 32 {
        out[32] = t.to_string();
    }
    out
}

/// The refused or guarded name a path's known tail reaches, wherever it
/// starts (`$X/.ssh/id`), if any.
pub(super) fn names_sensitive(tail: &str) -> Option<String> {
    let comps: Vec<&str> = tail.split('/').filter(|c| !c.is_empty()).collect();
    for name in SECRETS.iter().chain(GUARDED) {
        let n: Vec<&str> = name.split('/').collect();
        if comps.windows(n.len()).any(|w| w == n.as_slice()) {
            return Some(format!("~/{name}"));
        }
    }
    None
}
