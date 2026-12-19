//! A command's part in reading Observatory's own files (permissions_app.rs
//! has the rules), what a sed script does to files, and the few programs that
//! matter when only `~/Library` does: what the scope guard asks.

use super::super::app::{filters, not_a_reader, plain_wrapper, reads_only};
use super::super::lex::{Cmd, Word};
use super::super::{sed, Place};
use super::{short_c, Cand, Found, Step, Use, Walk, SHELLS};

impl Walk<'_> {
    /// What Observatory's own files ask of a command: one that names them
    /// only reads, and none in the line hands what it read to a program that
    /// could open or run it. Then what a sed script does to files.
    pub(super) fn reads_app(
        &mut self,
        name: &str,
        rest: &[String],
        rest_words: &[Word],
        found: &Found,
        cmd: &Cmd,
    ) -> Step {
        if let Some(p) = self.app.first() {
            let into = name == "cp"
                && rest_words
                    .last()
                    .is_some_and(|w| self.names_app(w) || w.text.starts_with('-'));
            if into || !reads_only(name, rest) {
                return Err(not_a_reader(name, p));
            }
            if let Some(w) = found.wrapped.iter().find(|w| !plain_wrapper(w)) {
                return Err(not_a_reader(w, p));
            }
            self.app_named = true;
        }
        if found.wrapped.iter().any(|w| w == "xargs") {
            self.guesses("`xargs` hands a program what it's given");
        }
        if cmd.piped && !filters(name, rest) {
            self.guesses(format!("`{name}` takes what's piped to it"));
        }
        if !matches!(name, "sed" | "gsed") {
            return Ok(());
        }
        let args: Vec<&str> = rest.iter().map(String::as_str).collect();
        let does = sed::does(&args);
        if !does.only_prints() {
            self.guesses("a sed script does more than print");
        }
        let word = |f: &String| Word {
            text: f.clone(),
            var: f.contains('$'),
            glob: false,
        };
        for f in &does.reads {
            self.path(&word(f), Use::Named)?;
        }
        for f in &does.writes {
            self.path(&word(f), Use::Written)?;
        }
        for c in &does.runs {
            self.nested(c)?;
            if !self.check.only_library {
                return Err("Run free never runs a sed script that runs commands (`e`).".into());
            }
        }
        if does.unread
            && !rest
                .iter()
                .any(|a| a.starts_with("-f") || a.starts_with("--fi"))
        {
            self.asks("Run free can't read this sed script, so it asks.");
        }
        Ok(())
    }

    fn names_app(&self, w: &Word) -> bool {
        self.cands(w).iter().any(|(_, c)| match c {
            Cand::Exact(p) | Cand::Pattern(p) => self.check.place(p) == Place::App,
            Cand::Unknown(_) => false,
        })
    }

    /// The programs that change where a later path leads, or run a line.
    pub(super) fn library_rules(
        &mut self,
        name: &str,
        rest: &[String],
        rest_words: &[Word],
        input: Option<String>,
    ) -> Step {
        match name {
            "eval" => self.nested(&rest.join(" "))?,
            "cd" | "pushd" | "popd" => self.cd(name, rest_words),
            "export" | "declare" | "typeset" | "local" | "readonly" => self.assign(rest_words),
            n if SHELLS.contains(&n) => {
                let code = rest.iter().position(|a| short_c(a));
                let line = code.and_then(|at| rest.get(at + 1)).cloned().or(input);
                if let Some(line) = line {
                    self.nested(&line)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
}
