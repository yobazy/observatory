//! A command's part in reading Observatory's own files (permissions_app.rs
//! has the rules), what a sed script does to files, and the few programs that
//! matter when only `~/Library` does: what the scope guard asks.

use super::super::app::{
    filters, imports, installed, not_a_reader, plain_wrapper, reads_only, replays,
};
use super::super::lex::{Cmd, Word};
use super::super::{sed, Place};
use super::{assignment, follow, Cand, Found, Step, Use, Walk, SHELLS};

impl Walk<'_> {
    /// What Observatory's own files ask of a command: one that names them
    /// only reads, and none in the line hands what it read to a program that
    /// could open or run it. Then what a sed script does to files.
    pub(super) fn reads_app(
        &mut self,
        program: &str,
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
            if into
                || !(installed(program) && reads_only(name, rest) || self.replays(program, rest))
            {
                return Err(not_a_reader(name, p));
            }
            if let Some(w) = (found.wrapped.iter()).find(|w| found.odd_wrapper || !plain_wrapper(w))
            {
                return Err(not_a_reader(w, p));
            }
        }
        if found.wrapped.iter().any(|w| w == "xargs") {
            self.guesses("`xargs` hands a program what it's given");
        }
        if cmd.piped && !(installed(program) && filters(name, rest)) {
            self.guesses(format!("`{name}` takes what's piped to it"));
        }
        // A module's folder is in the program, spelled any way it likes.
        if name == "jq" && rest.iter().any(|a| imports(a) && a.contains("search")) {
            return Err("This jq program reads a module from a folder it names itself.".into());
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
        // A script it can't read still names what it names.
        for t in rest
            .iter()
            .filter(|_| does.unread)
            .flat_map(|a| a.split_whitespace())
        {
            if t.starts_with(['/', '~']) {
                self.path(&word(&t.to_string()), Use::Named)?;
            }
        }
        Ok(())
    }

    /// The words of a command to check as paths. What's only printed, and
    /// grep's pattern, are text to the scope guard, as in its shell_paths.rs.
    pub(super) fn as_paths(&self, words: &[Word]) -> Vec<Word> {
        let name = words.first().map_or("", |w| w.text.as_str());
        if !self.check.only_library {
            return Self::named(words);
        }
        // A variable's value counts where it's used, unless it's the app's.
        let elsewhere = |w: &Word| {
            assignment(&w.text).is_some() && !w.text.to_lowercase().contains("observatory")
        };
        let words: Vec<Word> = words.iter().filter(|w| !elsewhere(w)).cloned().collect();
        let words = &words[..];
        if matches!(name, "echo" | "printf") && self.shown {
            return Vec::new();
        }
        let given = |w: &Word| {
            let t = &w.text;
            t.starts_with("--reg")
                || t.starts_with("--fi")
                || (t.starts_with('-') && !t.starts_with("--") && t.contains(['e', 'f']))
        };
        let greps = matches!(name, "grep" | "egrep" | "fgrep" | "rg");
        if !greps || words.iter().any(given) {
            return Self::named(words);
        }
        let mut words = words.to_vec();
        let pattern = (1..words.len()).find(|i| !words[*i].text.starts_with('-'));
        if let Some(i) = pattern {
            words.remove(i);
        }
        Self::named(&words)
    }

    /// `env -C dir` runs the command there.
    pub(super) fn env_dir(&mut self, flag: &str, next: Option<&Word>) {
        let dir = match flag.split_once('=') {
            Some((f, d)) if f.starts_with("--c") => Some(d.to_string()),
            _ if flag == "--chdir" => next.map(|w| w.text.clone()),
            _ if flag.starts_with("-C") && flag.len() > 2 => Some(flag[2..].to_string()),
            _ if flag == "-C" => next.map(|w| w.text.clone()),
            _ => None,
        };
        let cwd = self.check.cwd.clone();
        let dirs = dir.map(|d| self.fill(&d, &cwd)).unwrap_or_default();
        for d in dirs {
            self.been.push(follow(&cwd.join(d), &self.links));
        }
    }

    /// A moment's replay, by the project's own script from its own folder.
    fn replays(&self, program: &str, rest: &[String]) -> bool {
        self.been.is_empty()
            && self.check.place(&self.check.cwd) == Place::Project
            && replays(&self.check.roots, program, rest)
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
                let line = code.and_then(|at| shell_line(rest, at)).or(input);
                if let Some(line) = line {
                    self.nested(&line)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
}

/// `-c` among a shell's short flags (`-lc`).
pub(super) fn short_c(a: &str) -> bool {
    a.starts_with('-') && !a.starts_with("--") && a.contains('c')
}

/// The line `-c`, at `at`, runs: the next word that isn't a flag.
pub(super) fn shell_line(rest: &[String], at: usize) -> Option<String> {
    (rest[at + 1..].iter())
        .find(|a| !a.starts_with(['-', '+']))
        .cloned()
}
