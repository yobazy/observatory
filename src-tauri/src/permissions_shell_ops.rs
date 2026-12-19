//! Run free's rules for what a command does to files and branches
//! (permissions_shell.rs reads the command): where `cd` goes, deleting,
//! `find`, copying, moving, linking and unpacking, `git` and its pushes,
//! and a nested `claude`.

use super::super::lex::Word;
use super::super::places::{sensitive, upstream_of};
use super::super::{current_branch, follow, Place};
use super::{Cand, Found, Step, Use, Walk};
use std::path::{Path, PathBuf};

/// Whether one simple command's words are `git config …` setting something
/// in your own or the system's config, not a read.
pub(super) fn git_config_writes(rest: &[String]) -> bool {
    let has = |fs: &[&str]| rest.iter().any(|w| fs.contains(&w.as_str()));
    let after = rest
        .iter()
        .position(|w| w == "config")
        .map_or(&rest[..0], |i| &rest[i + 1..]);
    let reads = matches!(
        after
            .iter()
            .find(|w| !w.starts_with('-'))
            .map(String::as_str),
        Some("get" | "list")
    );
    has(&["--global", "--system"])
        && !reads
        && !has(&[
            "--get",
            "--get-all",
            "--get-regexp",
            "--get-urlmatch",
            "--list",
            "-l",
            "--show-origin",
            "--show-scope",
        ])
}

impl Walk<'_> {
    pub(super) fn cd(&mut self, name: &str, args: &[Word]) {
        self.been.extend(self.cwds.iter().cloned());
        let to = args
            .iter()
            .find(|a| !a.text.starts_with('-') || a.text == "-");
        if name == "popd" {
            match self.stack.as_mut().and_then(Vec::pop) {
                Some(prev) => self.cwds = prev,
                None => self.unknown_cwd(),
            }
            return;
        }
        let Some(to) = to else {
            if name == "cd" {
                self.cwds = self.homes.clone();
            } else {
                self.unknown_cwd();
            }
            return;
        };
        if to.text == "-"
            || to.text.starts_with('+')
            || (name == "pushd" && to.text.starts_with('-'))
        {
            self.unknown_cwd();
            return;
        }
        let cdpath = self.var("CDPATH");
        let mut next = Vec::new();
        for (cwd, cand) in self.cands(to) {
            match cand {
                Cand::Exact(p) => {
                    next.push(p);
                    if let Some(dirs) = &cdpath {
                        if !to.text.starts_with(['/', '.', '~']) {
                            for d in dirs.split(':').filter(|d| !d.is_empty()) {
                                next.push(follow(&cwd.join(d).join(&to.text), &self.links));
                            }
                        }
                    }
                }
                _ => {
                    self.unknown_cwd();
                    return;
                }
            }
        }
        if name == "pushd" {
            if let Some(stack) = self.stack.as_mut() {
                stack.push(self.cwds.clone());
            }
        }
        next.dedup();
        self.cwds = next;
    }

    /// Deleting: recursively only inside the checkout, a glob only there,
    /// never a folder above a guarded file, nor one moved out a moment ago;
    /// `xargs rm -r` only from the checkout and what it was handed there.
    pub(super) fn removes(
        &mut self,
        args: &[Word],
        found: &Found,
        piped_paths: &[PathBuf],
    ) -> Step {
        let recursive = args.iter().any(|a| {
            a.text == "--recursive"
                || (a.text.starts_with('-')
                    && !a.text.starts_with("--")
                    && a.text.contains(['r', 'R']))
        });
        let targets: Vec<&Word> = args.iter().filter(|a| !a.text.starts_with('-')).collect();
        if found.wrapped.iter().any(|w| w == "xargs") && recursive {
            let outside = self
                .cwds
                .iter()
                .chain(piped_paths)
                .find(|p| !self.inside(p))
                .cloned();
            if let Some(p) = outside {
                return Err(format!(
                    "Run free doesn't delete what it's handed outside the checkout ({}).",
                    p.display()
                ));
            }
        }
        for w in targets {
            for (_, cand) in self.cands(w) {
                match cand {
                    Cand::Exact(p) => {
                        let root = self.check.roots.contains(&p) || self.check.temp.contains(&p);
                        let from_outside = self
                            .moved
                            .iter()
                            .any(|m| p.starts_with(m) || m.starts_with(&p));
                        if recursive && (!self.inside(&p) || root || from_outside) {
                            return Err(format!(
                                "Run free doesn't delete {}: only folders inside the checkout.",
                                p.display()
                            ));
                        }
                        if sensitive(&self.check.home, self.check.own())
                            .iter()
                            .any(|s| s.starts_with(&p))
                        {
                            return Err(format!(
                                "Run free doesn't delete {}: it holds files Run free guards.",
                                p.display()
                            ));
                        }
                    }
                    Cand::Pattern(p) => {
                        if !self.inside(&p) {
                            return Err(format!(
                                "Run free doesn't delete {} outside the checkout.",
                                p.display()
                            ));
                        }
                    }
                    Cand::Unknown(_) => self.asks(format!(
                        "Run free can't tell what `rm {}` deletes, so it asks.",
                        w.text
                    )),
                }
            }
        }
        Ok(())
    }

    /// `find`: `-delete` only from inside the checkout, and what `-exec`
    /// runs, with `{}` standing for where it starts.
    pub(super) fn find(&mut self, args: &[Word]) -> Step {
        let starts: Vec<&Word> = args
            .iter()
            .take_while(|a| !a.text.starts_with(['-', '(', '!']))
            .collect();
        let start_texts: Vec<String> = if starts.is_empty() {
            vec![".".into()]
        } else {
            starts.iter().map(|w| w.text.clone()).collect()
        };
        if args.iter().any(|a| a.text == "-delete") {
            for t in &start_texts {
                for (_, cand) in self.cands(&Word {
                    text: t.clone(),
                    ..Word::default()
                }) {
                    if let Cand::Exact(p) | Cand::Pattern(p) = cand {
                        if !self.inside(&p) {
                            return Err(format!("Run free doesn't let `find -delete` delete in {}: only inside the checkout.", p.display()));
                        }
                    }
                }
            }
        }
        for (i, a) in args.iter().enumerate() {
            if matches!(a.text.as_str(), "-exec" | "-execdir" | "-ok" | "-okdir") {
                let run: Vec<String> = args[i + 1..]
                    .iter()
                    .take_while(|w| w.text != ";" && w.text != "+")
                    .map(|w| {
                        if w.text == "{}" {
                            start_texts.join(" ")
                        } else {
                            crate::scope_guard::quote(&w.text)
                        }
                    })
                    .collect();
                self.nested(&run.join(" "))?;
            }
        }
        Ok(())
    }

    /// Copying, moving, linking and unpacking: never writing over (or onto
    /// a folder above) a guarded file, never moving one away, never linking
    /// to your home, `/` or a guarded or refused place; a folder moved in
    /// from outside the checkout is remembered.
    pub(super) fn copies(&mut self, name: &str, args: &[Word]) -> Step {
        let mut plain: Vec<&Word> = Vec::new();
        let mut dest: Option<Word> = None;
        let mut it = args.iter().peekable();
        let mut extract = false;
        while let Some(a) = it.next() {
            let t = a.text.as_str();
            let into = matches!(
                (name, t),
                ("tar", "-C" | "--directory") | ("unzip", "-d") | (_, "-t" | "--target-directory")
            );
            if into {
                dest = it.next().cloned();
            } else if let Some(v) = t
                .strip_prefix("--directory=")
                .or_else(|| t.strip_prefix("--target-directory="))
            {
                dest = Some(Word {
                    text: v.into(),
                    ..a.clone()
                });
            } else if t.starts_with('-') {
                extract |=
                    (name == "tar" && !t.starts_with("--") && t.contains('x')) || t == "--extract";
            } else {
                plain.push(a);
            }
        }
        if name == "tar" && !extract && dest.is_none() {
            return Ok(());
        }
        if name == "ln" {
            return self.link(args, &plain);
        }
        let (sources, target): (Vec<&Word>, Option<Word>) = match (name, dest) {
            (_, Some(d)) => (plain.clone(), Some(d)),
            ("tee", None) => (Vec::new(), None),
            ("tar" | "unzip", None) => (
                Vec::new(),
                Some(Word {
                    text: ".".into(),
                    ..Word::default()
                }),
            ),
            (_, None) if plain.len() >= 2 => (
                plain[..plain.len() - 1].to_vec(),
                plain.last().map(|w| (*w).clone()),
            ),
            _ => (Vec::new(), None),
        };
        if name == "tee" {
            for w in &plain {
                self.path(w, Use::Written)?;
            }
            return Ok(());
        }
        if name == "mv" {
            for s in &sources {
                for (_, cand) in self.cands(s) {
                    if let Cand::Exact(p) = cand {
                        if sensitive(&self.check.home, self.check.own())
                            .iter()
                            .any(|g| g.starts_with(&p))
                            || self.check.guarded(&p)
                        {
                            return Err(format!(
                                "Run free doesn't move {}: it holds files Run free guards.",
                                p.display()
                            ));
                        }
                    }
                }
            }
        }
        let Some(target) = target else { return Ok(()) };
        for (_, cand) in self.cands(&target) {
            let Cand::Exact(d) = cand else {
                self.path(&target, Use::Written)?;
                continue;
            };
            let into_dir = d.is_dir() || target.text.ends_with('/');
            let landing: Vec<PathBuf> = if sources.is_empty() || !into_dir {
                vec![d.clone()]
            } else {
                sources
                    .iter()
                    .map(|s| {
                        let t = s.text.trim_end_matches('/');
                        let contents = t.ends_with("/.")
                            || t == "."
                            || (name == "rsync" && s.text.ends_with('/'));
                        match Path::new(t).file_name() {
                            Some(n) if !contents => d.join(n),
                            _ => d.clone(),
                        }
                    })
                    .collect()
            };
            for p in landing {
                self.path(
                    &Word {
                        text: p.display().to_string(),
                        ..Word::default()
                    },
                    Use::Written,
                )?;
                if name == "mv" {
                    for s in &sources {
                        for (_, c) in self.cands(s) {
                            if matches!(c, Cand::Exact(ref sp) if !self.inside(sp)) {
                                self.moved.push(p.clone());
                            }
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// `ln -s target link`: the target read from the link's folder.
    pub(super) fn link(&mut self, args: &[Word], plain: &[&Word]) -> Step {
        let symbolic = args.iter().any(|a| {
            (a.text.starts_with('-') && !a.text.starts_with("--") && a.text.contains('s'))
                || a.text == "--symbolic"
        });
        let (Some(target), Some(at)) = (plain.first(), plain.get(1).or(plain.first())) else {
            return Ok(());
        };
        for (cwd, cand) in self.cands(at) {
            let Cand::Exact(link) = cand else {
                self.asks(format!(
                    "Run free can't tell where `ln {}` makes its link, so it asks.",
                    at.text
                ));
                continue;
            };
            let link = if plain.len() < 2 || link.is_dir() {
                link.join(Path::new(&target.text).file_name().unwrap_or_default())
            } else {
                link
            };
            self.path(
                &Word {
                    text: link.display().to_string(),
                    ..Word::default()
                },
                Use::Written,
            )?;
            let from = if symbolic {
                link.parent().unwrap_or(&cwd).to_path_buf()
            } else {
                cwd.clone()
            };
            let mut inner = self.clone();
            inner.cwds = vec![from];
            for (_, t) in inner.cands(target) {
                let Cand::Exact(t) = t else {
                    self.asks(format!(
                        "Run free can't tell what `ln` links to in `{}`, so it asks.",
                        target.text
                    ));
                    continue;
                };
                let home_or_root = self.homes.contains(&t) || t == Path::new("/");
                let place = self.check.place(&t);
                if home_or_root
                    || matches!(place, Place::Library | Place::Secrets)
                    || self.above_guarded(&t)
                {
                    return Err(format!(
                        "Run free doesn't link to {}: a link there reaches what it never touches.",
                        t.display()
                    ));
                }
                self.links.push((link.clone(), t));
            }
        }
        Ok(())
    }

    /// `git`: `-C <dir>`, `config --global` writes, and pushes.
    pub(super) fn git(&mut self, rest: &[String], words: &[Word]) -> Step {
        let mut dirs = self.cwds.clone();
        let mut i = 0;
        while let Some(a) = rest.get(i) {
            match a.as_str() {
                "-C" => {
                    if let Some(w) = words.get(i + 1) {
                        dirs = self
                            .cands(w)
                            .into_iter()
                            .filter_map(|(_, c)| {
                                if let Cand::Exact(p) = c {
                                    Some(p)
                                } else {
                                    None
                                }
                            })
                            .collect();
                    }
                    i += 2;
                }
                "-c" | "--git-dir" | "--work-tree" | "--namespace" => i += 2,
                a if a.starts_with('-') => i += 1,
                _ => break,
            }
        }
        let sub = rest.get(i).map(String::as_str);
        if sub == Some("config") && git_config_writes(rest) {
            return Err(
                "`git config --global` changes ~/.gitconfig, which runs code, so Run free doesn't."
                    .into(),
            );
        }
        if sub == Some("push") {
            return self.pushes(&rest[i + 1..], &dirs);
        }
        Ok(())
    }

    /// `git push`'s refusals: force-pushing main (named, by a wildcard, as
    /// `HEAD` or `@` on it, or the branch you're on, or its upstream, when
    /// none is named), `--mirror`, every branch with force, or deleting main.
    pub(super) fn pushes(&self, args: &[String], dirs: &[PathBuf]) -> Step {
        let ons: Vec<(String, String)> = dirs
            .iter()
            .map(|d| {
                let b = if *d == self.check.cwd {
                    self.check.branch.clone()
                } else {
                    current_branch(d)
                };
                let b = b.unwrap_or_default();
                let up = if b.is_empty() {
                    String::new()
                } else {
                    upstream_of(d, &b)
                };
                (b, up)
            })
            .collect();
        let main = |d: &str| {
            let d = d.strip_prefix("refs/heads/").unwrap_or(d);
            let named = |n: &str| {
                n == "main"
                    || n == "master"
                    || super::super::places::glob(n, "main")
                    || super::super::places::glob(n, "master")
            };
            if d == "HEAD" || d == "@" {
                ons.iter().any(|(b, _)| named(b))
            } else {
                named(d)
            }
        };
        let (mut force, mut delete, mut all) = (false, false, false);
        let mut named = Vec::new();
        let mut it = args.iter();
        while let Some(a) = it.next() {
            match a.as_str() {
                "--mirror" => return Err("Run free never runs `git push --mirror`: it force-pushes every branch, main among them.".into()),
                "-f" | "--force" => force = true,
                a if a.starts_with("--force-with-lease") => force = true,
                "-d" | "--delete" => delete = true,
                "--all" | "--branches" => all = true,
                "-o" | "--push-option" | "--repo" | "--receive-pack" | "--exec" => {
                    it.next();
                }
                a if a.starts_with("--") => {}
                a if a.starts_with('-') => {
                    force |= a.contains('f');
                    delete |= a.contains('d');
                }
                _ => named.push(a.clone()),
            }
        }
        let specs = named.get(1..).unwrap_or_default();
        let no_main = || Err("Run free never force-pushes main.".to_string());
        if force && all {
            return no_main();
        }
        if force && specs.is_empty() && ons.iter().any(|(b, up)| main(b) || main(up)) {
            return no_main();
        }
        for spec in specs {
            let plus = spec.starts_with('+');
            let s = spec.trim_start_matches('+');
            let (src, dest) = s.split_once(':').unwrap_or((s, s));
            if (src.is_empty() || delete) && main(dest) {
                return Err("Run free never deletes main.".into());
            }
            if (force || plus) && main(dest) {
                return no_main();
            }
        }
        Ok(())
    }

    /// A `claude` started from a thread: never told to skip its
    /// permissions, turn hooks off, pick its own settings sources, or use
    /// another home or settings folder, which would leave Run free's hook.
    pub(super) fn claude(&self, rest: &[String], env: &[(String, String)]) -> Step {
        let no = |why: &str| {
            Err(format!(
                "Run free doesn't start `claude` {why}: it would run without Run free's hook."
            ))
        };
        if env
            .iter()
            .any(|(k, _)| k == "HOME" || k == "CLAUDE_CONFIG_DIR")
            || self.homes.len() > 1
            || self.var("CLAUDE_CONFIG_DIR").is_some()
        {
            return no("with another home or settings folder");
        }
        for (i, a) in rest.iter().enumerate() {
            let value = a
                .split_once('=')
                .map(|(_, v)| v.to_string())
                .or_else(|| rest.get(i + 1).cloned())
                .unwrap_or_default();
            if a == "--dangerously-skip-permissions" || a == "--allow-dangerously-skip-permissions"
            {
                return no("with `--dangerously-skip-permissions`");
            }
            if a.starts_with("--permission-mode") && value.contains("bypassPermissions") {
                return no("in bypass mode");
            }
            if a.starts_with("--setting-sources") {
                return no("with `--setting-sources`");
            }
            if a.starts_with("--settings") {
                let text = std::fs::read_to_string(self.check.cwd.join(&value)).unwrap_or(value);
                if text.contains("disableAllHooks") {
                    return no("with settings that turn hooks off");
                }
            }
        }
        Ok(())
    }
}
