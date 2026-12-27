//! What a project's lead reads without asking: its project, its own notes,
//! and your note folders (`notes.rs`), as task threads do. It only reads
//! those, and writes none but its own. A shell command's notes are left out
//! of the check only when everything they're piped through is known to just
//! read; whatever can't be told for sure asks.

use super::{in_library, notes, words, Guard, Place, Verdict};
use crate::permissions::{glob, on_disk};
use flat_shell::{pipes, Pipe};
use std::path::{Component, Path, PathBuf};

#[path = "flat_shell.rs"]
mod flat_shell;

/// The most paths a wildcard is followed to.
const MOST_MATCHES: usize = 2000;

/// Whether `command` only reads the files it's given and prints what it
/// found: no flag of its writes, runs a program, takes a list of files or
/// follows the links in a folder.
fn only_reads(command: &[String]) -> bool {
    let Some((program, args)) = command.split_first() else {
        return false;
    };
    let program = ["/usr/bin/", "/bin/"]
        .iter()
        .find_map(|d| program.strip_prefix(d))
        .unwrap_or(program);
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    // A flag among `-abc`, and a long one however it's shortened.
    let short = |no: &str| {
        args.iter()
            .any(|a| a.starts_with('-') && !a.starts_with("--") && a.contains(|c| no.contains(c)))
    };
    let long = |no: &[&str]| args.iter().any(|a| no.iter().any(|n| a.starts_with(n)));
    match program {
        "cat" | "head" | "tail" | "nl" | "cut" | "stat" | "tr" => true,
        "wc" => !long(&["--f"]),
        "ls" => !short("L") && !long(&["--d"]),
        "grep" | "egrep" | "fgrep" => !short("RS") && !long(&["--de"]),
        "rg" => !short("L") && !long(&["--pre", "--follow", "--hostname-bin"]),
        "sort" => args
            .iter()
            .all(|a| !a.starts_with("--") && !(a.starts_with('-') && a.contains(['o', 'T']))),
        "uniq" => args.iter().all(|a| a.starts_with('-')),
        "sed" => {
            let plain = |a: &&str| match a.strip_prefix("--") {
                Some(l) => matches!(l, "quiet" | "silent" | "regexp-extended" | "expression"),
                None => a[1..].chars().all(|c| "nErsue".contains(c)),
            };
            args.iter().filter(|a| a.starts_with('-')).all(plain)
                && crate::permissions::sed::does(&args).only_prints()
        }
        "find" => args.iter().filter(|a| a.starts_with('-')).all(|a| {
            const TESTS: &[&str] = &[
                "-H",
                "-E",
                "-name",
                "-iname",
                "-path",
                "-ipath",
                "-regex",
                "-iregex",
                "-type",
                "-maxdepth",
                "-mindepth",
                "-mtime",
                "-mmin",
                "-newer",
                "-size",
                "-empty",
                "-prune",
                "-not",
                "-a",
                "-and",
                "-o",
                "-or",
                "-print",
                "-print0",
                "-ls",
            ];
            // `-mtime -7`
            TESTS.contains(a) || a[1..].starts_with(|c: char| c.is_ascii_digit())
        }),
        _ => false,
    }
}

/// Every path `p` stands for on disk, its `*` and `?` followed; None when
/// it can't be told. A part that matches nothing stands for nothing.
fn matches(p: &Path) -> Option<Vec<PathBuf>> {
    let mut found = vec![PathBuf::new()];
    for part in p.components() {
        let name = part.as_os_str().to_str()?;
        if !matches!(part, Component::Normal(_)) || !name.contains(['*', '?']) {
            found.iter_mut().for_each(|f| f.push(name));
            continue;
        }
        let mut next = Vec::new();
        for dir in &found {
            let entries = match std::fs::read_dir(dir) {
                Ok(e) => e,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) if dir.is_file() => continue,
                Err(_) => return None,
            };
            for e in entries {
                let entry = e.ok()?.file_name();
                let entry = entry.to_str()?;
                if glob(name, entry) && (name.starts_with('.') || !entry.starts_with('.')) {
                    next.push(dir.join(entry));
                }
                if next.len() > MOST_MATCHES {
                    return None;
                }
            }
        }
        found = next;
    }
    Some(found)
}

impl Guard {
    /// Whether `p` is one of your notes, as it's written and once its links
    /// are followed: one in a vault may lead anywhere.
    fn is_note(&self, p: &Path) -> bool {
        let (home, real) = (on_disk(&self.home), on_disk(p));
        notes::is_notes(&self.home, p)
            && notes::is_notes(&home, &real)
            && !in_library(&self.home, p)
            && !in_library(&home, &real)
    }

    /// Whether a shell word names your notes and nothing else, wildcards
    /// and all.
    fn names_notes(&self, word: &str) -> bool {
        let path = ["$HOME/", "${HOME}/", "~/", "/"]
            .iter()
            .find_map(|h| word.strip_prefix(h));
        // What the shell would still fill in, or `..` out of where a link leads.
        if path.is_none_or(|p| {
            p.contains(['$', '{', '[', '\\', '\n'])
                || p.contains("**")
                || p.split('/').any(|s| s == "..")
        }) {
            return false;
        }
        matches(&self.resolve(word)).is_some_and(|all| all.iter().all(|p| self.is_note(p)))
    }

    pub(super) fn reading(&self, raw: Option<&str>) -> Verdict {
        let Some(raw) = raw.filter(|r| !r.trim().is_empty()) else {
            return Verdict::Allow;
        };
        let p = self.resolve(raw);
        match self.place(&p) {
            Place::Notes | Place::Project => Verdict::Allow,
            Place::Library => Verdict::Deny(format!(
                "{} is in ~/Library, which a lead never reads.",
                p.display()
            )),
            Place::Home | Place::System if self.top || self.is_note(&p) => Verdict::Allow,
            Place::Home | Place::System => {
                Verdict::Ask(format!("{} is outside this lead's project.", p.display()))
            }
        }
    }

    /// The words of `command` whose paths are judged: all of them, but for
    /// your notes in a pipe that only reads.
    pub(super) fn judged_words(&self, command: &str) -> Vec<String> {
        let Some(pipes) = pipes(command) else {
            return words(command);
        };
        let judged = |p: &Pipe| {
            let reads = !p.redirects && p.commands.iter().all(|c| only_reads(c));
            p.commands
                .iter()
                .flatten()
                .filter(|w| !(reads && self.names_notes(w)))
                .flat_map(|w| words(w))
                .collect::<Vec<_>>()
        };
        pipes.iter().flat_map(judged).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::PathBuf;

    /// A home with a vault in it, gone when the test ends.
    struct Home(PathBuf);
    impl Home {
        fn new(name: &str) -> Self {
            let h = std::env::temp_dir().join(format!("obs-lead-{name}-{}", std::process::id()));
            for d in [
                "vault/.obsidian",
                "vault/Career",
                "code/shop",
                "code/billing",
            ] {
                std::fs::create_dir_all(h.join(d)).unwrap();
            }
            std::fs::write(h.join("vault/Career/What I Can Say.md"), "x").unwrap();
            Self(h)
        }
        fn guard(&self) -> Guard {
            Guard {
                roots: vec![self.0.join("code/shop")],
                notes: self.0.join(".config/observatory/leads"),
                level: 3,
                home: self.0.clone(),
                cwd: self.0.join("code/shop"),
                top: false,
            }
        }
        fn bash(&self, command: &str) -> Verdict {
            self.guard().judge("Bash", &json!({ "command": command }))
        }
        fn tool(&self, tool: &str, path: &str) -> Verdict {
            self.guard()
                .judge(tool, &json!({ "file_path": path, "path": path }))
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_lead_reads_your_notes_without_asking() {
        let h = Home::new("reads");
        let memory = "~/.claude/projects/-code-shop/memory";
        assert_eq!(
            h.tool("Read", "~/vault/Career/What I Can Say.md"),
            Verdict::Allow
        );
        assert_eq!(
            h.tool("Read", &format!("{memory}/MEMORY.md")),
            Verdict::Allow
        );
        assert_eq!(h.tool("Grep", "~/vault/Career"), Verdict::Allow);
        for cmd in [
            // The two that stopped leads for days (2026-12-27).
            "head -c 7000 ~/vault/Career/\"What I Can Say.md\"",
            &format!("cat {memory}/pr.md; echo ----; ssh pc 'cd /data/x && gh pr view 664'"),
            &format!("ls {memory} && grep -rn 'a b' ~/vault/Career | head -5"),
            "sed -n '1,20p' ~/vault/Career/plan.md 2>/dev/null",
            "cat ~/vault/Career/*.md",
            "find ~/vault/Career -name '*.md'",
            "find ~/vault/Career -name '*.md' -mtime -7 | sort | head -20",
            "grep -rl 'a|b' ~/vault/Career 2>/dev/null | wc -l && echo done > out.txt",
            "rg -n plan \"$HOME/vault/Career\" 2>&1 | sort -u",
        ] {
            assert_eq!(h.bash(cmd), Verdict::Allow, "{cmd}");
        }
    }

    #[test]
    fn a_lead_still_asks_to_change_a_note_or_read_anything_else() {
        let h = Home::new("asks");
        for cmd in [
            "rm ~/vault/Career/plan.md",
            "echo hi >> ~/vault/Career/plan.md",
            "cat ~/vault/Career/a.md > ~/vault/Career/b.md",
            "sed -i '' 's/a/b/' ~/vault/Career/plan.md",
            "find ~/vault/Career -name '*.md' -delete",
            "find ~/vault/Career -exec rm {} +",
            "mv ~/vault/Career/plan.md ~/vault/Career/old.md",
            "cd ~/vault/Career && rm plan.md",
            "python3 fix.py ~/vault/Career/plan.md",
            "cat \"$(rm ~/vault/Career/plan.md)\"",
            "cat ~/vault/.obsidian/app.json",
            "cat ~/vault/Career/../../code/billing/.env",
            "cat ~/vault/Career/a.md ~/code/billing/.env",
            "cat ~/vault/{Career/a/b,../../../.ssh/id}",
            "cat ~/.claude/settings.json",
            // A read handed to something that changes what it names.
            "find ~/vault/Career -name '*.md' | xargs rm",
            "find ~/vault/Career -name '*.md' |\n  xargs rm",
            "find ~/vault/Career -print0 | sort -z | xargs -0 rm",
            "grep -rl foo ~/vault/Career | xargs sed -i 's/foo/bar/'",
            "find ~/vault/Career -name '*.md' | while read f; do rm \"$f\"; done",
            "for f in ~/vault/Career/*.md; do rm \"$f\"; done",
            "(find ~/vault/Career) | xargs rm",
            "{ find ~/vault/Career; } | xargs rm",
            "rm $(find ~/vault/Career)",
            "find ~/vault/Career > list; xargs rm < list",
            "find ~/vault/Career -fprint list; xargs rm < list",
            "find ~/vault/Career | tee list; xargs rm < list",
            "find ~/vault/Career | sort -o list; xargs rm < list",
            "cat ~/vault/Career/plan.md; rm $_",
            "cat() { rm \"$@\"; }; cat ~/vault/Career/plan.md",
            "alias cat=rm\ncat ~/vault/Career/plan.md",
            "./cat ~/vault/Career/plan.md",
            "cat ~/vault/Career/plan.md | sh",
            "cat ~/vault/Career/a.md # '~/vault/x\nrm ~/vault/Career/a.md #'",
            // A reader's own flag that writes, runs or follows links.
            "sed -I '' 's/a/b/' ~/vault/Career/plan.md",
            "sed --in-pl 's/a/b/' ~/vault/Career/plan.md",
            "sed 's/a/b/w list' ~/vault/Career/plan.md",
            "rg --pre rm x ~/vault/Career",
            "rg --pre=rm x ~/vault/Career",
            "rg --hostname-bin ./x --hyperlink-format default x ~/vault/Career",
            "rg -nL x ~/vault/Career",
            "grep -Rn x ~/vault/Career",
            "find -L ~/vault/Career -name '*.md'",
            "find ~/vault/Career -name x -ok rm {} +",
        ] {
            assert!(matches!(h.bash(cmd), Verdict::Ask(_)), "{cmd}");
        }
        assert!(matches!(
            h.tool("Read", "~/code/billing/.env"),
            Verdict::Ask(_)
        ));
        for tool in ["Write", "Edit"] {
            assert!(matches!(
                h.tool(tool, "~/vault/Career/plan.md"),
                Verdict::Deny(_)
            ));
        }
        assert!(matches!(
            h.bash("cat ~/vault/Career/a.md ~/Library/x"),
            Verdict::Deny(_)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_a_vault_is_judged_by_where_it_leads() {
        let h = Home::new("links");
        let link = |to: &str, at: &str| {
            std::os::unix::fs::symlink(h.0.join(to), h.0.join(at)).unwrap();
        };
        link("code/billing", "vault/billing");
        link("vault/Career", "vault/work");
        assert!(matches!(
            h.tool("Read", "~/vault/billing/.env"),
            Verdict::Ask(_)
        ));
        assert!(matches!(
            h.bash("cat ~/vault/billing/.env"),
            Verdict::Ask(_)
        ));
        assert_eq!(h.bash("cat ~/vault/work/plan.md"), Verdict::Allow);
        std::fs::write(h.0.join("code/billing/secrets.txt"), "x").unwrap();
        for cmd in [
            "cat ~/vault/*/secrets.txt",
            "cat ~/vault/bill?ng/secrets.txt",
            "cat ~/vault/[b]illing/secrets.txt",
            "cat ~/vault/**/secrets.txt",
            "cat ~/vault/{billing,x}/secrets.txt",
            "cat ~/vault/$D/secrets.txt",
            "ls ~/vault/*",
            "cat ~/va*/billing/secrets.txt",
            "cat ~/vault/work/../secrets.txt",
        ] {
            assert!(matches!(h.bash(cmd), Verdict::Ask(_)), "{cmd}");
        }
        assert_eq!(h.bash("cat ~/vault/wor?/*.md"), Verdict::Allow);
    }
}
