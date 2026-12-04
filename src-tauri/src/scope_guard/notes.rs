//! Your note folders, which a task thread reads and writes without asking:
//! Claude's memory folders (`~/.claude/projects/<project>/memory`) and any
//! Obsidian vault under your home (a folder with `.obsidian` in it). Threads
//! save notes there all the time, and you'd approve every one.
//!
//! A vault's hidden folders (`.obsidian`, `.git`, `.trash`) still ask, since
//! a plugin or a git hook written there runs code.

use std::path::{Component, Path};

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
    if let [".claude", "projects", _, "memory", ..] = parts.as_slice() {
        return true;
    }
    // The vault is a folder below your home, never your home itself; check
    // from the nearest one up, and stop at a hidden folder.
    let mut dir = home.to_path_buf();
    let mut vault = false;
    for part in &parts[..parts.len().saturating_sub(1)] {
        dir.push(part);
        if vault && part.starts_with('.') {
            return false;
        }
        vault = vault || (!part.starts_with('.') && dir.join(".obsidian").is_dir());
    }
    vault
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn claude_memory_folders_are_notes_and_the_rest_of_claude_is_not() {
        let home = Path::new("/Users/me");
        let yes = "/Users/me/.claude/projects/-Users-me-code-shop/memory/MEMORY.md";
        assert!(is_notes(home, Path::new(yes)));
        for no in [
            "/Users/me/.claude/settings.json",
            "/Users/me/.claude/projects/-Users-me-code-shop/session.jsonl",
            "/Users/me/.claude/projects/memory",
            "/Users/you/.claude/projects/x/memory/a.md",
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
        std::fs::remove_dir_all(&home).unwrap();
    }
}
