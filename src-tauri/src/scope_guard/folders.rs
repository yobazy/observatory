//! Folders outside its project a task thread uses without asking: the
//! system's and the toolchains' to read, scratch folders to write too.
//! Note folders are in `notes.rs`.

use std::path::Path;

/// Home folders a thread reads its tools from: Claude's own, and the
/// toolchains' (`~/.local/bin/nebula`, `~/.cargo/bin/cargo`).
pub(super) const TOOL_DIRS: &[&str] = &[
    ".claude", ".local", ".cargo", ".rustup", ".npm", ".nvm", ".bun", ".pyenv", ".cache",
];

/// Folders outside your home a thread reads from without asking: the
/// system's own and its toolchains'. Anything else outside its project asks.
pub(super) const SYSTEM_READS: &[&str] = &[
    "/usr",
    "/bin",
    "/sbin",
    "/opt",
    "/etc",
    "/private/etc",
    "/dev",
    "/System",
    "/Library",
    "/Applications",
    "/nix",
];

/// The folders in `~/Library` Observatory keeps its own files in: its
/// prefs, permissions and logs, moments, pastes, caches, and Observatory
/// Dev's build folder. Each is named after the app (`dev.bazil.observatory`,
/// `Observatory Dev`, `Observatory Dev live.log`, `observatory-serve.log`).
const APP_PARENTS: &[&str] = &["Application Support", "Caches", "Logs"];
const APP_NAMES: &[&str] = &["dev.bazil.observatory", "observatory"];

/// Whether `name`, a file or folder in one of `APP_PARENTS`, is Observatory's.
pub(crate) fn app_name(name: &str) -> bool {
    let name = name.to_lowercase();
    APP_NAMES.iter().any(|a| name.starts_with(a))
}

/// Whether `p` is in one of Observatory's own folders in `~/Library`, which
/// a thread may read (to debug the app, or a moment or paste it was pointed
/// at) but never change. `p` has no `..` left in it.
pub(crate) fn app_reads(home: &Path, p: &Path) -> bool {
    let Ok(rest) = p.strip_prefix(home.join("Library")) else {
        return false;
    };
    let mut parts = rest.components().map(|c| c.as_os_str().to_string_lossy());
    match (parts.next(), parts.next()) {
        (Some(parent), Some(name)) => APP_PARENTS.contains(&parent.as_ref()) && app_name(&name),
        _ => false,
    }
}

/// Whether every path the glob `pattern` can match is in Observatory's own
/// folders: its folder's name is written out, at least as far as
/// `Observatory` (`~/Library/Logs/Observatory*.log`), and no `..` follows.
pub(crate) fn app_pattern(home: &Path, pattern: &Path) -> bool {
    let Ok(rest) = pattern.strip_prefix(home.join("Library")) else {
        return false;
    };
    let parts: Vec<_> = rest
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect();
    let (Some(parent), Some(name)) = (parts.first(), parts.get(1)) else {
        return false;
    };
    let written = name.split(['*', '?', '[']).next().unwrap_or_default();
    !parts.iter().any(|p| p == "..") && APP_PARENTS.contains(&parent.as_ref()) && app_name(written)
}

/// Folders a thread writes scratch files to without asking.
pub(super) const TEMP_DIRS: &[&str] = &[
    "/tmp",
    "/private/tmp",
    "/var/folders",
    "/private/var/folders",
    "/dev",
];

#[cfg(test)]
mod tests {
    use super::{app_pattern, app_reads};
    use std::path::Path;

    #[test]
    fn observatorys_own_folders_in_library_are_the_ones_a_thread_reads() {
        let home = Path::new("/Users/you");
        let lib = Path::new("/Users/you/Library");
        for ok in [
            "Application Support/dev.bazil.observatory/permissions.json",
            "Application Support/dev.bazil.observatory/dev/permission-log.jsonl",
            "Application Support/dev.bazil.observatory/moments/2026-12-03/moment.json",
            "Application Support/dev.bazil.observatory",
            "Application Support/Observatory Dev/live.pid",
            "Caches/dev.bazil.observatory/dev/x",
            "Logs/Observatory Dev live.log",
            "Logs/observatory-serve.log",
        ] {
            assert!(app_reads(home, &lib.join(ok)), "{ok}");
        }
        for no in [
            "Application Support",
            "Application Support/Google/Chrome/Default/Cookies",
            "Keychains/login.keychain-db",
            "Logs/DiagnosticReports/x.ips",
            "Preferences/dev.bazil.observatory.plist",
            "WebKit/dev.bazil.observatory/x",
            "LaunchAgents/dev.bazil.observatory.devbuild.plist",
        ] {
            assert!(!app_reads(home, &lib.join(no)), "{no}");
        }
        assert!(!app_reads(home, Path::new("/Library/Logs/Observatory.log")));
    }

    #[test]
    fn a_glob_counts_only_when_it_cant_leave_observatorys_folders() {
        let home = Path::new("/Users/you");
        let lib = Path::new("/Users/you/Library");
        for ok in [
            "Logs/Observatory*",
            "Logs/Observatory Dev*.log",
            "Application Support/dev.bazil.observatory/*.json",
        ] {
            assert!(app_pattern(home, &lib.join(ok)), "{ok}");
        }
        for no in [
            "Logs/*",
            "Logs/O*",
            "*/dev.bazil.observatory/x",
            "Application Support/dev.bazil.observatory/../*",
            "Keychains/*",
        ] {
            assert!(!app_pattern(home, &lib.join(no)), "{no}");
        }
    }
}
