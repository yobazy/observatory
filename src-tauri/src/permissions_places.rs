//! The places Run free (permissions.rs) treats specially: keys and sign-ins
//! it never touches, and files it never changes because they run code or
//! set the agent's own rules, including what could take its own hook or
//! bypass mode's launcher out. Plus following a path to where it is on disk,
//! and the branch a checkout is on.

use crate::scope_guard::{lexical, scopes_path, Kind, Scopes};
use std::path::{Path, PathBuf};

/// Where keys and sign-ins live, under your home.
const SECRETS: &[&str] = &[
    ".ssh",
    ".aws",
    ".gnupg",
    ".netrc",
    ".kube",
    ".docker/config.json",
    ".config/gh",
    ".config/gcloud",
    ".claude/.credentials.json",
    ".git-credentials",
    ".npmrc",
    ".cargo/credentials",
    ".cargo/credentials.toml",
    ".local/share/keyrings",
];

/// Files under your home that run code or set the agent's own rules: shell
/// startup files, git's config, Claude's MCP servers, user services, and
/// Claude itself. Run free refuses changing them; reading them stays allowed.
const GUARDED: &[&str] = &[
    ".zshrc",
    ".zprofile",
    ".zshenv",
    ".zlogin",
    ".zlogout",
    ".bashrc",
    ".bash_profile",
    ".bash_login",
    ".bash_logout",
    ".profile",
    ".config/fish",
    ".gitconfig",
    ".config/git",
    ".claude.json",
    ".config/systemd/user",
    ".local/bin/claude",
    ".local/share/claude",
];
/// The same, in any `.claude` folder (yours, a checkout's) and in
/// `$CLAUDE_CONFIG_DIR`: its settings and hooks, so a thread can't take Run
/// free's own hook out, turn hooks off, or add one of its own.
const CLAUDE_GUARDED: &[&str] = &[
    "settings.json",
    "settings.local.json",
    "hooks",
    ".claude.json",
];

/// Claude's settings folder when `$CLAUDE_CONFIG_DIR` moves it.
fn claude_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .filter(|d| d.is_absolute())
}

pub(super) fn is_secret(home: &Path, p: &Path) -> bool {
    SECRETS.iter().any(|s| p.starts_with(home.join(s)))
        || claude_dir().is_some_and(|d| p.starts_with(d.join(".credentials.json")))
}

/// Whether `p` is one of the guarded files: under your home, in any
/// `.claude` folder or `$CLAUDE_CONFIG_DIR`, or one of Run free's own.
pub(super) fn guarded(home: &Path, p: &Path) -> bool {
    guarded_in(home, claude_dir().as_deref(), &own_files(), p)
}

/// [`guarded`] with Claude's settings folder at `claude` and Run free's own
/// files at `own`.
pub(super) fn guarded_in(home: &Path, claude: Option<&Path>, own: &[PathBuf], p: &Path) -> bool {
    let named_claude = p
        .ancestors()
        .filter(|a| a.file_name().is_some_and(|n| n == ".claude"))
        .map(Path::to_path_buf);
    GUARDED.iter().any(|g| p.starts_with(home.join(g)))
        || own.iter().any(|d| p.starts_with(d))
        || named_claude
            .chain(claude.map(Path::to_path_buf))
            .any(|d| CLAUDE_GUARDED.iter().any(|f| p.starts_with(d.join(f))))
}

/// What sets how Run free itself works, so a thread can't change it:
/// Observatory's config (permissions.json, the launcher, its settings),
/// the guard's (`scopes.json`, which names the leads), nebula's settings
/// (its harnesses), this binary (its `.app` on a Mac), and every `claude`
/// on the PATH, which the launcher starts.
fn own_files() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = crate::app_dirs::config_dir().into_iter().collect();
    out.push(crate::scope_guard::guard_dir());
    out.push(nebula_core::paths::config_path());
    out.push(nebula_core::paths::config_local_path());
    if let Ok(exe) = std::env::current_exe() {
        let exe = on_disk(&exe);
        let app = exe
            .ancestors()
            .find(|a| a.extension().is_some_and(|e| e == "app"))
            .map(Path::to_path_buf);
        out.extend(app);
        out.push(exe);
    }
    for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        let claude = dir.join("claude");
        out.push(on_disk(&claude));
        out.push(lexical(&claude));
    }
    out.into_iter().map(|p| on_disk(&lexical(&p))).collect()
}

/// `p` as the disk has it: its deepest folder that exists with symlinks
/// resolved, and the rest as written, so a link (or a link's link) can't
/// hide where a path leads.
pub(crate) fn on_disk(p: &Path) -> PathBuf {
    for at in p.ancestors() {
        if let Ok(real) = std::fs::canonicalize(at) {
            let rest = p.strip_prefix(at).unwrap_or(Path::new(""));
            return if rest.as_os_str().is_empty() {
                real
            } else {
                real.join(rest)
            };
        }
    }
    p.to_path_buf()
}

/// The branch checked out in the checkout around `dir`, from its `HEAD`
/// (a worktree's in its git folder). None when detached or outside git.
pub(crate) fn current_branch(dir: &Path) -> Option<String> {
    let (top, _) = super::checkout_of(&on_disk(dir))?;
    let git = top.join(".git");
    let head = if git.is_dir() {
        git.join("HEAD")
    } else {
        let text = std::fs::read_to_string(&git).ok()?;
        lexical(&top.join(text.trim().strip_prefix("gitdir:")?.trim())).join("HEAD")
    };
    let text = std::fs::read_to_string(head).ok()?;
    text.trim()
        .strip_prefix("ref: refs/heads/")
        .map(str::to_string)
}

/// The leads and the top lead the app has started (`scopes.json`), so Run
/// free leaves them to their own guard even where the list it was handed
/// is older than they are.
pub fn lead_ids() -> Vec<String> {
    std::fs::read_to_string(scopes_path())
        .ok()
        .and_then(|t| serde_json::from_str::<Scopes>(&t).ok())
        .map(|s| {
            s.agents
                .into_iter()
                .filter(|a| matches!(a.kind, Kind::Lead | Kind::Top))
                .map(|a| a.id)
                .collect()
        })
        .unwrap_or_default()
}
