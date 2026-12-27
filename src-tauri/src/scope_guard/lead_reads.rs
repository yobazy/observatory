//! What a project's lead reads without asking: its project, its own notes,
//! and your note folders (`notes.rs`), as task threads do. It only reads
//! those: it writes none but its own, so a shell command goes by what it does
//! with a note, and one that can't be told for sure asks as before.

use super::{notes, segments, shell_paths, words, Guard, Place, Verdict};
use crate::permissions::on_disk;
use std::path::Path;

/// Programs that only read the files they're given, or whose writes
/// `shell_paths` tells (`sed -i`, `find -delete`).
const READERS: &[&str] = &[
    "cat", "head", "tail", "ls", "wc", "stat", "file", "diff", "cmp", "nl", "cut", "grep", "egrep",
    "fgrep", "rg", "sed", "find",
];

impl Guard {
    /// Whether `p` is one of your notes, as it's written and once its links
    /// are followed: one in a vault may lead anywhere.
    fn is_note(&self, p: &Path) -> bool {
        notes::is_notes(&self.home, p) && notes::is_notes(&on_disk(&self.home), &on_disk(p))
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
    /// your notes where it only reads them.
    pub(super) fn judged_words(&self, command: &str) -> Vec<String> {
        // What runs inside another command's words isn't looked into.
        if ["$(", "`", "<(", ">(", "<<", "$'"]
            .iter()
            .any(|s| command.contains(s))
        {
            return words(command);
        }
        let mut out = Vec::new();
        for seg in segments(command) {
            let program = seg[0].rsplit('/').next().unwrap_or("");
            let mut files = Vec::new();
            if READERS.contains(&program) {
                shell_paths::simple(&seg, &mut files);
            }
            for w in &seg {
                let mut named = files.iter().filter(|f| f.word == *w).peekable();
                let read = named.peek().is_some()
                    && named.all(|f| !f.write)
                    && !w.contains('{')
                    && self.is_note(&self.resolve(w));
                if !read {
                    out.extend(words(w));
                }
            }
        }
        out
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
    }
}
