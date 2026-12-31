//! Pre-accepting an agent CLI's "trust this folder?" prompt for a worktree
//! Observatory itself created, so a dispatched prompt isn't swallowed by the
//! menu. Off unless turned on in Settings (`trustPreflight`), and only for the
//! CLIs whose mechanism is known (launch.ts's `preflightTrust`):
//!
//! - Claude Code: `projects["<folder>"].hasTrustDialogAccepted = true` in
//!   `~/.claude.json` (or `$CLAUDE_CONFIG_DIR/.claude.json`). Nothing else in
//!   the file changes, though it's written back with its keys in sorted order.
//! - Codex: a `[projects."<folder>"]` table with `trust_level = "trusted"`
//!   appended to `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`), only
//!   when the file has no table for that folder yet.
//! - Cursor: a new file `~/.cursor/projects/<slug>/.workspace-trusted` holding
//!   `{"trustedAt": "<time>", "workspacePath": "<folder>"}`, where the slug is
//!   the folder with every run of characters other than letters and digits
//!   made one `-`. An existing file is left as it is, and nothing is made
//!   before Cursor has made `~/.cursor/projects` itself.
//!
//! Claude Code keys a project by its path, so the folder is trusted under the
//! path as given and, when it differs, its resolved (symlink-free) path.
//!
//! Both files belong to the CLI, which may write them at any moment, so a
//! write only goes ahead when the file hasn't changed since it was read, and
//! lands through a temporary file and a rename.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/agent-launch/trust/

use crate::cli_files::{json_object, json_text, update_file};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

fn home() -> PathBuf {
    crate::scope_guard::home()
}

/// Whether `folder` may be trusted at all: an absolute git checkout (its
/// `.git` a folder or a worktree's file) that isn't the home folder or `/`,
/// and sits inside one of `roots` (the project's checkouts' parents).
pub fn trustable(folder: &Path, home: &Path, roots: &[PathBuf]) -> Result<(), String> {
    if !folder.is_absolute() {
        return Err("the folder isn't an absolute path".into());
    }
    let folder = crate::scope_guard::lexical(folder);
    if folder == Path::new("/") || folder == crate::scope_guard::lexical(home) {
        return Err("the home folder is never trusted on its own".into());
    }
    if !folder.join(".git").exists() {
        return Err("the folder isn't a git checkout".into());
    }
    if !roots
        .iter()
        .any(|r| folder.starts_with(crate::scope_guard::lexical(r)))
    {
        return Err("the folder is outside the project's worktrees".into());
    }
    Ok(())
}

/// `config` (Claude Code's `.claude.json`) with each of `keys` trusted.
/// None when they all already were, so the file is left alone.
pub fn claude_trusted(
    mut config: Map<String, Value>,
    keys: &[String],
) -> Result<Option<Map<String, Value>>, String> {
    let projects = config
        .entry("projects")
        .or_insert_with(|| Value::Object(Map::new()));
    let Some(projects) = projects.as_object_mut() else {
        return Err("its projects aren't an object".into());
    };
    let mut changed = false;
    for key in keys {
        let entry = projects
            .entry(key.clone())
            .or_insert_with(|| Value::Object(Map::new()));
        let Some(entry) = entry.as_object_mut() else {
            return Err("its entry for the folder isn't an object".into());
        };
        if entry.get("hasTrustDialogAccepted") != Some(&Value::Bool(true)) {
            entry.insert("hasTrustDialogAccepted".into(), Value::Bool(true));
            changed = true;
        }
    }
    Ok(changed.then_some(config))
}

/// The keys Claude Code may file `folder` under: as given, and resolved.
fn claude_keys(folder: &str) -> Vec<String> {
    let mut keys = vec![folder.to_string()];
    if let Ok(real) = std::fs::canonicalize(folder) {
        let real = real.to_string_lossy().into_owned();
        if real != folder {
            keys.push(real);
        }
    }
    keys
}

pub(crate) fn claude_config() -> PathBuf {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir).join(".claude.json"),
        _ => home().join(".claude.json"),
    }
}

fn trust_claude(config: &Path, folder: &str) -> Result<bool, String> {
    let keys = claude_keys(folder);
    update_file(config, |text| {
        // No file yet: Claude Code hasn't run, and makes its own.
        let Some(now) = json_object(config, text)? else {
            return Ok(None);
        };
        claude_trusted(now, &keys)?.map(json_text).transpose()
    })
}

/// A TOML basic string for `s`.
fn toml_string(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04X}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// `config` (Codex's `config.toml`) with a trusted table for `folder` added
/// at the end. None when the file names the folder anywhere already, as a
/// table header (with a comment after it or not) or an inline entry in a
/// `[projects]` table: a choice you made there stands, and a second table
/// for it would make the file invalid.
pub fn codex_trusted(config: &str, folder: &str) -> Option<String> {
    let header = format!("[projects.{}]", toml_string(folder));
    if config.contains(&toml_string(folder)) || config.contains(&format!("'{folder}'")) {
        return None;
    }
    let mut out = config.to_string();
    if !out.is_empty() && !out.ends_with('\n') {
        out.push('\n');
    }
    if !out.is_empty() {
        out.push('\n');
    }
    out.push_str(&format!("{header}\ntrust_level = \"trusted\"\n"));
    Some(out)
}

fn codex_config() -> PathBuf {
    match std::env::var_os("CODEX_HOME") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir).join("config.toml"),
        _ => home().join(".codex/config.toml"),
    }
}

fn trust_codex(config: &Path, folder: &str) -> Result<bool, String> {
    update_file(config, |text| {
        Ok(text.and_then(|now| codex_trusted(now, folder)))
    })
}

/// Cursor's folder name for a workspace under `~/.cursor/projects`.
pub fn cursor_slug(folder: &str) -> String {
    let mut out = String::new();
    for c in folder.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_matches('-').to_string()
}

fn cursor_projects() -> PathBuf {
    home().join(".cursor/projects")
}

/// Create the folder's trust marker under `projects` (Cursor's
/// `~/.cursor/projects`), once Cursor has made that folder, when the marker
/// isn't there yet.
fn trust_cursor(projects: &Path, folder: &str) -> Result<bool, String> {
    if !projects.is_dir() {
        return Ok(false);
    }
    let slug = cursor_slug(folder);
    if slug.is_empty() {
        return Err("the folder has no name Cursor could file it under".into());
    }
    let dir = projects.join(slug);
    let marker = dir.join(".workspace-trusted");
    if marker.exists() {
        return Ok(false);
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let secs = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let at = crate::scope_guard::rfc3339(secs);
    let text = serde_json::json!({ "trustedAt": at, "workspacePath": folder }).to_string();
    let tmp = dir.join(".workspace-trusted.observatory-tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &marker).map_err(|e| e.to_string())?;
    Ok(true)
}

pub(crate) fn gemini_config() -> PathBuf {
    match std::env::var_os("AGY_DIR") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir).join("settings.json"),
        _ => home().join(".gemini/antigravity-cli/settings.json"),
    }
}

/// `config` (Antigravity CLI's `settings.json`) with each of `keys` in
/// `trustedWorkspaces`. None when all are already trusted.
pub fn gemini_trusted(
    mut config: Map<String, Value>,
    keys: &[String],
) -> Result<Option<Map<String, Value>>, String> {
    let list = config
        .entry("trustedWorkspaces")
        .or_insert_with(|| Value::Array(Vec::new()));
    let Some(list) = list.as_array_mut() else {
        return Err("its trustedWorkspaces isn't a list".into());
    };
    let mut changed = false;
    for key in keys {
        if !list.iter().any(|v| v.as_str() == Some(key.as_str())) {
            list.push(Value::String(key.clone()));
            changed = true;
        }
    }
    Ok(changed.then_some(config))
}

fn trust_gemini(config: &Path, folder: &str) -> Result<bool, String> {
    let keys = claude_keys(folder);
    update_file(config, |text| {
        let Some(now) = json_object(config, text)? else {
            return Ok(None);
        };
        gemini_trusted(now, &keys)?.map(json_text).transpose()
    })
}

/// The step for one CLI, against its config file (or, for Cursor, its
/// projects folder) at `config`.
pub fn apply(step: &str, config: &Path, folder: &str) -> Result<bool, String> {
    // A config that's a symlink (a dotfiles repo) is written where it points,
    // so the rename doesn't replace the link with a plain file.
    let resolved = std::fs::canonicalize(config).ok();
    let config = resolved.as_deref().unwrap_or(config);
    match step {
        "claude-json" => trust_claude(config, folder),
        "codex-toml" => trust_codex(config, folder),
        "cursor-file" => trust_cursor(config, folder),
        "gemini-json" => trust_gemini(config, folder),
        other => Err(format!("no trust step called {other}")),
    }
}

/// Pre-accept `step`'s trust prompt for `folder`, a worktree the app made in
/// a project whose checkouts sit under `roots`. True when a file was changed,
/// false when it was already trusted or the CLI has no config yet.
#[tauri::command]
pub async fn trust_folder(
    step: String,
    folder: String,
    roots: Vec<String>,
) -> Result<bool, String> {
    // Off the main thread: a large ~/.claude.json takes a moment to rewrite.
    tauri::async_runtime::spawn_blocking(move || {
        let roots: Vec<PathBuf> = roots.into_iter().map(PathBuf::from).collect();
        trustable(Path::new(&folder), &home(), &roots)?;
        let config = match step.as_str() {
            "claude-json" => claude_config(),
            "codex-toml" => codex_config(),
            "cursor-file" => cursor_projects(),
            "gemini-json" => gemini_config(),
            other => return Err(format!("no trust step called {other}")),
        };
        apply(&step, &config, &folder)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("observatory-trust-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn claude_trust_sets_only_the_folders_flag_and_keeps_the_rest() {
        let dir = temp("claude");
        let config = dir.join(".claude.json");
        let before = json!({
            "numStartups": 12,
            "projects": {
                "/r/other": { "hasTrustDialogAccepted": false, "allowedTools": ["Bash"] },
                "/r/wt": { "history": [1, 2] }
            }
        });
        std::fs::write(&config, before.to_string()).unwrap();
        assert!(apply("claude-json", &config, "/r/wt").unwrap());
        let after: Value =
            serde_json::from_str(&std::fs::read_to_string(&config).unwrap()).unwrap();
        assert_eq!(after["numStartups"], 12);
        assert_eq!(
            after["projects"]["/r/other"]["hasTrustDialogAccepted"],
            false
        );
        assert_eq!(
            after["projects"]["/r/other"]["allowedTools"],
            json!(["Bash"])
        );
        assert_eq!(after["projects"]["/r/wt"]["hasTrustDialogAccepted"], true);
        assert_eq!(after["projects"]["/r/wt"]["history"], json!([1, 2]));
        // Again: nothing to do, the file isn't touched.
        assert!(!apply("claude-json", &config, "/r/wt").unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_config_is_written_through_and_stays_a_link() {
        let dir = temp("link");
        let real = dir.join("dotfiles-claude.json");
        std::fs::write(&real, "{}").unwrap();
        let link = dir.join(".claude.json");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(apply("claude-json", &link, "/r/wt").unwrap());
        assert!(std::fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&real).unwrap()).unwrap();
        assert_eq!(v["projects"]["/r/wt"]["hasTrustDialogAccepted"], true);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn claude_trust_leaves_a_missing_or_broken_config_alone() {
        let dir = temp("claude-missing");
        let config = dir.join(".claude.json");
        assert!(!apply("claude-json", &config, "/r/wt").unwrap());
        assert!(!config.exists());
        std::fs::write(&config, "[1,2]").unwrap();
        assert!(apply("claude-json", &config, "/r/wt").is_err());
        assert_eq!(std::fs::read_to_string(&config).unwrap(), "[1,2]");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn codex_trust_appends_one_table_once() {
        let dir = temp("codex");
        let config = dir.join("config.toml");
        std::fs::write(&config, "model = \"gpt-5\"").unwrap();
        assert!(apply("codex-toml", &config, "/r/wt \"x\"").unwrap());
        assert_eq!(
            std::fs::read_to_string(&config).unwrap(),
            "model = \"gpt-5\"\n\n[projects.\"/r/wt \\\"x\\\"\"]\ntrust_level = \"trusted\"\n"
        );
        assert!(!apply("codex-toml", &config, "/r/wt \"x\"").unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn codex_keeps_a_choice_already_made_for_the_folder() {
        let made = "[projects.\"/r/wt\"]\ntrust_level = \"untrusted\"\n";
        assert_eq!(codex_trusted(made, "/r/wt"), None);
        assert_eq!(codex_trusted("[projects.'/r/wt']\n", "/r/wt"), None);
        assert_eq!(
            codex_trusted("[projects.\"/r/wt\"] # mine\n", "/r/wt"),
            None
        );
        assert_eq!(
            codex_trusted(
                "[projects]\n\"/r/wt\" = { trust_level = \"untrusted\" }\n",
                "/r/wt"
            ),
            None
        );
        // Another folder whose path starts the same is a different folder.
        assert!(codex_trusted("[projects.\"/r/wt-2\"]\n", "/r/wt").is_some());
    }

    #[test]
    fn cursor_trust_writes_one_marker_in_its_own_folder() {
        assert_eq!(
            cursor_slug("/Users/me/code/shop-fix 2"),
            "Users-me-code-shop-fix-2"
        );
        let dir = temp("cursor");
        let projects = dir.join("projects");
        // Cursor hasn't run: nothing is made.
        assert!(!apply("cursor-file", &projects, "/r/wt").unwrap());
        assert!(!projects.exists());
        std::fs::create_dir_all(&projects).unwrap();
        assert!(apply("cursor-file", &projects, "/r/wt").unwrap());
        let marker = projects.join("r-wt/.workspace-trusted");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&marker).unwrap()).unwrap();
        assert_eq!(v["workspacePath"], "/r/wt");
        assert!(v["trustedAt"].as_str().unwrap().ends_with('Z'));
        assert!(!apply("cursor-file", &projects, "/r/wt").unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_checkouts_inside_the_projects_worktrees_are_trustable() {
        let dir = temp("guard");
        let home = dir.join("home");
        let root = home.join("code");
        let wt = root.join("shop-fix");
        std::fs::create_dir_all(&wt).unwrap();
        std::fs::write(wt.join(".git"), "gitdir: /x\n").unwrap();
        let plain = root.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        let roots = vec![root.clone()];
        assert!(trustable(&wt, &home, &roots).is_ok());
        assert!(trustable(Path::new("shop-fix"), &home, &roots).is_err());
        assert!(trustable(&plain, &home, &roots).is_err());
        assert!(trustable(&wt, &home, &[dir.join("elsewhere")]).is_err());
        // `..` can't climb out of the root.
        assert!(trustable(&root.join("shop-fix/../../.."), &home, &roots).is_err());
        std::fs::create_dir_all(home.join(".git")).unwrap();
        assert!(trustable(&home, &home, std::slice::from_ref(&home)).is_err());
        assert!(trustable(Path::new("/"), &home, &[PathBuf::from("/")]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_write_of_the_clis_between_the_read_and_the_rename_is_kept() {
        let dir = temp("race");
        let path = dir.join("f.json");
        std::fs::write(&path, "{}").unwrap();
        let mut reads = Vec::new();
        let changed = update_file(&path, |now| {
            reads.push(now.unwrap_or_default().to_string());
            if reads.len() == 1 {
                // The CLI writes while this change is being made.
                std::fs::write(&path, "{\"theirs\":1}").unwrap();
            }
            let mut m = json_object(&path, now)?.unwrap_or_default();
            m.insert("mine".into(), Value::from(1));
            json_text(m).map(Some)
        })
        .unwrap();
        assert!(changed);
        assert_eq!(reads, ["{}", "{\"theirs\":1}"]);
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(v, serde_json::json!({ "theirs": 1, "mine": 1 }));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn threads_trusting_folders_at_once_each_keep_theirs() {
        let dir = temp("together");
        let config = dir.join(".claude.json");
        std::fs::write(&config, r#"{ "numStartups": 2 }"#).unwrap();
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let config = config.clone();
                std::thread::spawn(move || {
                    apply("claude-json", &config, &format!("/r/wt{i}")).unwrap()
                })
            })
            .collect();
        for h in handles {
            assert!(h.join().unwrap());
        }
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&config).unwrap()).unwrap();
        assert_eq!(v["numStartups"], 2);
        for i in 0..8 {
            assert_eq!(
                v["projects"][format!("/r/wt{i}")]["hasTrustDialogAccepted"],
                true,
                "wt{i}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_private_config_stays_private_and_no_temporary_file_is_left() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp("mode");
        let config = dir.join(".claude.json");
        std::fs::write(&config, "{}").unwrap();
        std::fs::set_permissions(&config, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert!(apply("claude-json", &config, "/r/wt").unwrap());
        let mode = std::fs::metadata(&config).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        let left: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(left, [".claude.json"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
