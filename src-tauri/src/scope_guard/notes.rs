//! Your note folders, which a task thread reads and writes without asking,
//! and a lead only reads (`lead_reads.rs`):
//! Claude's memory folders (`~/.claude/projects/<project>/memory`), the
//! leads' notes (`~/.config/observatory/leads`) and any Obsidian vault under
//! your home (a folder with `.obsidian` in it). Threads save notes there all
//! the time, and you'd approve every one.
//!
//! Still asked: deleting a note, moving it out or emptying it; and a vault's
//! hidden files and folders (`.obsidian`, `.git`), since a plugin or a git
//! hook written there runs code. The rest of `~/.config/observatory` is the
//! guard's own settings and logs, so it asks too.

use std::path::{Component, Path};

use super::Verdict;

/// What a task thread may do with `p` in a note folder; None outside them.
pub(super) fn verdict(home: &Path, p: &Path, remove: bool) -> Option<Verdict> {
    if !is_notes(home, p) {
        return None;
    }
    Some(if remove {
        Verdict::Ask(format!(
            "{} is in your notes: deleting, moving or emptying a note asks first.",
            p.display()
        ))
    } else {
        Verdict::Allow
    })
}

/// Whether `p` (absolute, without `..`) is in one of your note folders.
pub(super) fn is_notes(home: &Path, p: &Path) -> bool {
    let Ok(rest) = p.strip_prefix(home) else {
        return false;
    };
    let parts: Vec<&str> = rest
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str(),
            _ => None,
        })
        .collect();
    match parts.as_slice() {
        [".claude", "projects", _, "memory", ..] => return true,
        [".config", "observatory", "leads", ..] => return true,
        _ => {}
    }
    // The vault is a folder below your home, never your home itself or the
    // path named; anything hidden inside it, the path named too, isn't a note.
    let mut dir = home.to_path_buf();
    let mut vault = false;
    for (i, part) in parts.iter().enumerate() {
        if vault && part.starts_with('.') {
            return false;
        }
        dir.push(part);
        let above = i + 1 < parts.len();
        vault = vault || (above && !part.starts_with('.') && dir.join(".obsidian").is_dir());
    }
    vault
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn memory_and_lead_notes_are_notes_but_the_guards_own_files_are_not() {
        let home = Path::new("/Users/me");
        let yes = "/Users/me/.claude/projects/-Users-me-code-shop/memory/MEMORY.md";
        assert!(is_notes(home, Path::new(yes)));
        let lead = "/Users/me/.config/observatory/leads/answers.log";
        assert!(is_notes(home, Path::new(lead)));
        for no in [
            "/Users/me/.claude/settings.json",
            "/Users/me/.claude/projects/-Users-me-code-shop/session.jsonl",
            "/Users/me/.claude/projects/memory",
            "/Users/you/.claude/projects/x/memory/a.md",
            "/Users/me/.config/observatory/scopes.json",
            "/Users/me/.config/observatory/automations.json",
            "/Users/me/.config/observatory-evil/leads/a.md",
        ] {
            assert!(!is_notes(home, Path::new(no)), "{no}");
        }
    }

    #[test]
    fn a_vault_under_home_is_notes_but_its_hidden_folders_are_not() {
        let home: PathBuf = std::env::temp_dir().join(format!("obs-notes-{}", std::process::id()));
        let vault = home.join("Documents/obsidian/vault");
        std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
        std::fs::create_dir_all(home.join("code/shop")).unwrap();
        for yes in ["Plans/new folder/plan.md", "note.md"] {
            assert!(is_notes(&home, &vault.join(yes)), "{yes}");
        }
        for no in [
            vault.join(".obsidian/plugins/x/main.js"),
            vault.join(".git/hooks/pre-commit"),
            // Named as the target itself: `cp -r x/. <vault>/.obsidian`.
            vault.join(".obsidian"),
            vault.join(".git"),
            home.join("Documents/obsidian/other.md"),
            home.join("code/shop/a.md"),
            vault.clone(),
        ] {
            assert!(!is_notes(&home, &no), "{}", no.display());
        }
        // A vault at your home itself doesn't make your home a note folder.
        std::fs::create_dir_all(home.join(".obsidian")).unwrap();
        assert!(!is_notes(&home, &home.join("code/shop/a.md")));
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_task_thread_writes_notes_without_asking_and_other_home_folders_still_ask() {
        use super::super::{decide, Kind, Scope, Scopes, Verdict};
        use serde_json::json;
        // Not in a temp folder, which takes writes anyway.
        let home = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(format!("target/obs-notes-t-{}", std::process::id()));
        let vault = home.join("Documents/obsidian/vault");
        std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
        let repo = home.join("code/shop").display().to_string();
        let me = Scope {
            id: "t1".into(),
            name: "Thread t1".into(),
            kind: Kind::Task,
            project: "p-shop".into(),
            project_name: "shop".into(),
            roots: vec![repo.clone()],
            worktree: "w-main".into(),
            worktree_path: repo.clone(),
            level: Some(3),
            notes: None,
            guarded: true,
        };
        let all = Scopes {
            agents: vec![me.clone()],
        };
        let judge = |tool: &str, input: serde_json::Value| {
            let c = json!({ "tool_name": tool, "tool_input": input, "cwd": repo });
            decide(&all, &me, &c, &home)
        };
        let note = vault.join("Projects/plan.md").display().to_string();
        let memory = "~/.claude/projects/-code-shop/memory/MEMORY.md";
        for (tool, input) in [
            ("Write", json!({ "file_path": note })),
            ("Read", json!({ "file_path": note })),
            ("Edit", json!({ "file_path": memory })),
            ("Bash", json!({ "command": format!("echo hi >> '{note}'") })),
        ] {
            assert_eq!(judge(tool, input.clone()), Verdict::Allow, "{tool} {input}");
        }
        let Verdict::Ask(why) = judge("Write", json!({ "file_path": "~/Documents/plan.md" }))
        else {
            panic!("a write elsewhere in your home should ask")
        };
        assert!(why.starts_with("Leaving shop: "), "{why}");
        let plugin = vault
            .join(".obsidian/plugins/x/main.js")
            .display()
            .to_string();
        assert!(matches!(
            judge("Write", json!({ "file_path": plugin })),
            Verdict::Ask(_)
        ));
        for (tool, input) in [
            (
                "Write",
                json!({ "file_path": "~/.config/observatory/leads/a.md" }),
            ),
            (
                "Bash",
                json!({ "command": format!("mv /tmp/new.md '{note}'") }),
            ),
            ("Write", json!({ "file_path": note, "content": "# Plan\n" })),
        ] {
            assert_eq!(judge(tool, input.clone()), Verdict::Allow, "{tool} {input}");
        }
        let v = vault.display();
        for (tool, input) in [
            ("Bash", json!({ "command": format!("rm '{note}'") })),
            (
                "Bash",
                json!({ "command": format!("rm -rf '{v}/Projects'") }),
            ),
            ("Bash", json!({ "command": format!("mv '{note}' /tmp/") })),
            ("Bash", json!({ "command": format!(": > '{note}'") })),
            ("Bash", json!({ "command": format!("rm {memory}") })),
            ("Write", json!({ "file_path": note, "content": " \n" })),
            (
                "Bash",
                json!({ "command": format!("cp -r /tmp/evil/. '{v}/.obsidian'") }),
            ),
            (
                "Write",
                json!({ "file_path": "~/.config/observatory/scopes.json" }),
            ),
            (
                "Write",
                json!({ "file_path": "~/.config/observatory-evil/leads/a.md" }),
            ),
        ] {
            let got = judge(tool, input.clone());
            assert!(matches!(got, Verdict::Ask(_)), "{tool} {input}: {got:?}");
        }
        let Verdict::Ask(why) = judge("Bash", json!({ "command": format!("rm '{note}'") })) else {
            panic!()
        };
        assert_eq!(
            why,
            format!("{note} is in your notes: deleting, moving or emptying a note asks first.")
        );
        std::fs::remove_dir_all(&home).unwrap();
    }
}
