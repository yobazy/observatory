//! The places Run free (permissions.rs) treats specially: keys and sign-ins
//! it never touches, and files it never changes because they run code or
//! set the agent's own rules, including what could take its own hook or
//! bypass mode's launcher out. Plus following a path to where it is on disk
//! (symlinks by hand, dangling ones too), glob patterns that could reach
//! those places, and the branch a checkout is on and pushes to.

use crate::scope_guard::{lexical, scopes_path, Kind, Scopes};
use std::collections::VecDeque;
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};

/// Where keys and sign-ins live, under your home.
pub(super) const SECRETS: &[&str] = &[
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
/// startup files and their plugins, git's config, Claude's MCP servers, user
/// services and autostart entries, Cargo's config, and Claude itself. Run
/// free refuses changing them; reading them stays allowed.
pub(super) const GUARDED: &[&str] = &[
    ".zshrc",
    ".zprofile",
    ".zshenv",
    ".zlogin",
    ".zlogout",
    ".bashrc",
    ".bash_profile",
    ".bash_login",
    ".bash_logout",
    ".bash_aliases",
    ".profile",
    ".oh-my-zsh/custom",
    ".config/fish",
    ".gitconfig",
    ".config/git",
    ".claude.json",
    ".config/systemd/user",
    ".config/autostart",
    ".cargo/config",
    ".cargo/config.toml",
    ".local/bin/claude",
    ".local/share/claude",
];
/// The same in Claude's own settings folder (`~/.claude`, and
/// `$CLAUDE_CONFIG_DIR`): its settings, hooks, plugins, agents and skills,
/// so a thread can't take Run free's hook out or add code Claude runs.
/// `CLAUDE.md` is instructions, not code, and stays editable.
const CLAUDE_GUARDED: &[&str] = &[
    "settings.json",
    "settings.local.json",
    "hooks",
    "plugins",
    "agents",
    "skills",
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

/// Whether `p` is guarded: under your home, in Claude's settings folder
/// (`~/.claude` or `claude`), a checkout's `.claude/settings.local.json`,
/// a Python `.pth` file (it runs at every start), or one of `own`, Run
/// free's own files.
pub(super) fn guarded_in(home: &Path, claude: Option<&Path>, own: &[PathBuf], p: &Path) -> bool {
    let claude_dirs = [Some(home.join(".claude")), claude.map(Path::to_path_buf)];
    let local_settings = p.ends_with(".claude/settings.local.json")
        || p.ancestors()
            .any(|a| a.ends_with(".claude/settings.local.json"));
    let pth = p.extension().is_some_and(|e| e == "pth")
        && p.components()
            .any(|c| c.as_os_str() == "site-packages" || c.as_os_str() == "dist-packages");
    GUARDED.iter().any(|g| p.starts_with(home.join(g)))
        || own.iter().any(|d| p.starts_with(d))
        || claude_dirs
            .iter()
            .flatten()
            .any(|d| CLAUDE_GUARDED.iter().any(|f| p.starts_with(d.join(f))))
        || local_settings
        || pth
}

/// Every place Run free refuses or guards that a path can be checked
/// against as a whole (not by pattern): for globs, and for a folder moved,
/// copied over or deleted above one.
pub(super) fn sensitive(home: &Path, own: &[PathBuf]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = SECRETS
        .iter()
        .chain(GUARDED)
        .map(|s| home.join(s))
        .collect();
    out.push(home.join("Library"));
    for d in [Some(home.join(".claude")), claude_dir()]
        .into_iter()
        .flatten()
    {
        out.extend(CLAUDE_GUARDED.iter().map(|f| d.join(f)));
        out.push(d.join(".credentials.json"));
    }
    out.extend(own.iter().cloned());
    out
}

/// What sets how Run free itself works, so a thread can't change it:
/// Observatory's config (permissions.json, the launcher, its settings),
/// the guard's (`scopes.json`, which names the leads), nebula's settings
/// (its harnesses), this binary (its `.app` on a Mac), and every `claude`
/// on the PATH, which the launcher starts.
pub(super) fn own_files() -> Vec<PathBuf> {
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

/// `p` as the disk has it, every symlink on the way followed by hand: one
/// that points nowhere yet (a dangling link) still leads where it says,
/// and `links` are links a command made a moment before (`ln -s`), which
/// aren't on disk yet. `..` steps out of where a link led, as the kernel
/// does.
pub(crate) fn follow(p: &Path, links: &[(PathBuf, PathBuf)]) -> PathBuf {
    let mut todo: VecDeque<OsString> = VecDeque::new();
    let mut out = PathBuf::from("/");
    for c in p.components() {
        match c {
            Component::Normal(n) => todo.push_back(n.to_os_string()),
            Component::ParentDir => todo.push_back("..".into()),
            Component::RootDir | Component::CurDir | Component::Prefix(_) => {}
        }
    }
    let mut hops = 0;
    while let Some(c) = todo.pop_front() {
        if c == ".." {
            out.pop();
            continue;
        }
        let next = out.join(&c);
        let target = links
            .iter()
            .rev()
            .find(|(l, _)| *l == next)
            .map(|(_, t)| t.clone())
            .or_else(|| std::fs::read_link(&next).ok());
        match target {
            Some(t) if hops < 40 => {
                hops += 1;
                if t.is_absolute() {
                    out = PathBuf::from("/");
                }
                let mut ahead: VecDeque<OsString> = t
                    .components()
                    .filter_map(|c| match c {
                        Component::Normal(n) => Some(n.to_os_string()),
                        Component::ParentDir => Some("..".into()),
                        _ => None,
                    })
                    .collect();
                ahead.extend(todo);
                todo = ahead;
            }
            _ => out = next,
        }
    }
    out
}

/// `p` with symlinks followed: [`follow`] with no links of a command's own.
pub(crate) fn on_disk(p: &Path) -> PathBuf {
    follow(p, &[])
}

/// Whether the glob `pattern` (`*`, `?`, `[…]`) matches `name`.
pub(super) fn glob(pattern: &str, name: &str) -> bool {
    fn go(p: &[char], n: &[char]) -> bool {
        match p.first() {
            None => n.is_empty(),
            Some('*') => (0..=n.len()).any(|i| go(&p[1..], &n[i..])),
            Some('?') => !n.is_empty() && go(&p[1..], &n[1..]),
            Some('[') => {
                let Some(end) = p.iter().position(|&c| c == ']').filter(|&e| e > 1) else {
                    return n.first() == Some(&'[') && go(&p[1..], &n[1..]);
                };
                let (set, negate) = match p[1] {
                    '!' | '^' => (&p[2..end], true),
                    _ => (&p[1..end], false),
                };
                let Some(&c) = n.first() else { return false };
                let mut hit = false;
                let mut i = 0;
                while i < set.len() {
                    if i + 2 < set.len() && set[i + 1] == '-' {
                        hit |= (set[i]..=set[i + 2]).contains(&c);
                        i += 3;
                    } else {
                        hit |= set[i] == c;
                        i += 1;
                    }
                }
                hit != negate && go(&p[end + 1..], &n[1..])
            }
            Some(&c) => n.first() == Some(&c) && go(&p[1..], &n[1..]),
        }
    }
    let (p, n): (Vec<char>, Vec<char>) = (pattern.chars().collect(), name.chars().collect());
    go(&p, &n)
}

/// How the glob path `pattern` meets `place`: `Some(true)` when it reaches
/// into it (or is it), `Some(false)` when it lies above it, None when it
/// can't meet it. `**` matches any run of folders.
pub(super) fn glob_meets(pattern: &Path, place: &Path) -> Option<bool> {
    let p: Vec<String> = pattern
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    let t: Vec<String> = place
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    for (i, pc) in p.iter().enumerate() {
        if pc == "**" {
            return Some(true);
        }
        match t.get(i) {
            None => return Some(true),
            Some(tc) if glob(pc, tc) => {}
            Some(_) => return None,
        }
    }
    Some(p.len() >= t.len())
}

/// The checkout's git folder for `HEAD` and the repo's for `config`.
fn git_dirs(dir: &Path) -> Option<(PathBuf, PathBuf)> {
    let (top, main) = super::checkout_of(&on_disk(dir))?;
    let git = top.join(".git");
    let own = if git.is_dir() {
        git
    } else {
        let text = std::fs::read_to_string(&git).ok()?;
        lexical(&top.join(text.trim().strip_prefix("gitdir:")?.trim()))
    };
    Some((own, main.join(".git")))
}

/// The branch checked out in the checkout around `dir`, from its `HEAD`
/// (a worktree's in its git folder). None when detached or outside git.
pub(crate) fn current_branch(dir: &Path) -> Option<String> {
    let (own, _) = git_dirs(dir)?;
    let text = std::fs::read_to_string(own.join("HEAD")).ok()?;
    text.trim()
        .strip_prefix("ref: refs/heads/")
        .map(str::to_string)
}

/// The branch `branch` pushes to by default: its upstream's
/// (`branch.<name>.merge` in the repo's config), else its own name.
pub(super) fn upstream_of(dir: &Path, branch: &str) -> String {
    let config = git_dirs(dir)
        .and_then(|(_, repo)| std::fs::read_to_string(repo.join("config")).ok())
        .unwrap_or_default();
    let header = format!("[branch \"{branch}\"]");
    let mut inside = false;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line == header;
        } else if inside {
            if let Some(v) = line
                .strip_prefix("merge")
                .map(str::trim)
                .and_then(|v| v.strip_prefix('='))
            {
                return v.trim().trim_start_matches("refs/heads/").to_string();
            }
        }
    }
    branch.to_string()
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
