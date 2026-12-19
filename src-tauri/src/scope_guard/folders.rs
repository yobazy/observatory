//! Folders outside its project a task thread uses without asking: the
//! system's and the toolchains' to read, scratch folders to write too.
//! Note folders are in `notes.rs`.

use super::{TaskGuard, Verdict};
use crate::permissions::{app::library_refusal, glob_meets, on_disk};
use std::path::{Component, Path, PathBuf};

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

/// What a thread may read of Observatory's own in `~/Library`, to debug the
/// app: these and nothing else. The same folders hold keys (`push-vapid.json`,
/// `push-subscriptions.json`, `paired-devices.json`, `pair-offers.json`), so
/// a file not named here is refused, one added later too. Before adding one,
/// check that nothing in it is a key, a token or a hash of one.
const APP_FILES: &[&str] = &[
    "Logs/Observatory Dev.log",
    "Logs/Observatory Dev live.log",
    "Logs/observatory-serve.log",
    "Caches/dev.bazil.observatory/daemon-start.log",
    "Caches/dev.bazil.observatory/dev/daemon-start.log",
];
/// The app's folder, and a dev build's in it (app_dirs.rs).
const APP_DIRS: &[&str] = &[
    "Application Support/dev.bazil.observatory",
    "Application Support/dev.bazil.observatory/dev",
];
/// In each of `APP_DIRS`: its settings and logs, and the folders of marked
/// moments (⇧⌘M) and long pastes, which a prompt points its thread at.
const APP_DIR_FILES: &[&str] = &[
    "desktop.json",
    "permissions.json",
    "permission-log.jsonl",
    "usage-log.jsonl",
    "usage-log.1.jsonl",
];
const APP_DIR_FOLDERS: &[&str] = &["moments", "pastes"];
/// The most entries looked through for links before a folder is refused.
const MOST_ENTRIES: usize = 20_000;

/// `p` in `~/Library`, as the path from there; None anywhere else. A Mac's
/// disk doesn't tell `~/library` from `~/Library`, and shows your home under
/// `/System/Volumes/Data` too.
fn from_library(home: &Path, p: &Path) -> Option<PathBuf> {
    let mac = cfg!(any(target_os = "macos", test));
    let data = Path::new("/system/volumes/data");
    let start: PathBuf = p.components().take(4).collect();
    let p = if mac && Path::new(&start.to_string_lossy().to_lowercase()) == data {
        Path::new("/").join(p.components().skip(4).collect::<PathBuf>())
    } else {
        p.to_path_buf()
    };
    let library = home.join("Library");
    let mut parts = p.components();
    for want in library.components() {
        let (want, got) = (want.as_os_str(), parts.next()?.as_os_str());
        let same = want == got
            || (mac
                && want.to_string_lossy().to_lowercase() == got.to_string_lossy().to_lowercase());
        if !same {
            return None;
        }
    }
    Some(parts.as_path().to_path_buf())
}

pub(crate) fn in_library(home: &Path, p: &Path) -> bool {
    from_library(home, p).is_some()
}

/// Whether nothing under `dir` is a link, which could lead a recursive read
/// to a file that's refused. One that can't be looked through isn't clear.
fn no_links(dir: &Path) -> bool {
    let mut left = MOST_ENTRIES;
    let mut dirs = vec![dir.to_path_buf()];
    while let Some(d) = dirs.pop() {
        let entries = match std::fs::read_dir(&d) {
            Ok(e) => e,
            Err(e) => {
                use std::io::ErrorKind::{NotADirectory, NotFound};
                if matches!(e.kind(), NotFound | NotADirectory) {
                    continue;
                }
                return false;
            }
        };
        for entry in entries {
            let Ok(kind) = entry
                .as_ref()
                .map_err(|_| ())
                .and_then(|e| e.file_type().map_err(|_| ()))
            else {
                return false;
            };
            if kind.is_symlink() || left == 0 {
                return false;
            }
            left -= 1;
            if let (true, Ok(entry)) = (kind.is_dir(), entry) {
                dirs.push(entry.path());
            }
        }
    }
    true
}

/// Whether `p` is one of the things of Observatory's a thread may read
/// (never change). `p` has no `..` left in it and its links are followed.
pub(crate) fn app_reads(home: &Path, p: &Path) -> bool {
    let Ok(rest) = p.strip_prefix(home.join("Library")) else {
        return false;
    };
    if APP_FILES.iter().any(|f| rest == Path::new(f)) {
        return true;
    }
    APP_DIRS.iter().any(|d| {
        let d = Path::new(d);
        APP_DIR_FILES.iter().any(|f| rest == d.join(f))
            || APP_DIR_FOLDERS.iter().any(|f| rest.starts_with(d.join(f)))
    }) && no_links(p)
}

/// Whether `pattern`, a word with a glob or a variable in it, can match
/// something in `~/Library` a thread may not read.
pub(super) fn globs_library(home: &Path, pattern: &Path) -> bool {
    let library = home.join("Library");
    // `~/*` lists it; only what goes into it counts. `/**` is mostly text.
    let into =
        pattern.components().count() > library.components().count() && !pattern.starts_with("/**");
    let meets = in_library(home, pattern) || (into && glob_meets(pattern, &library) == Some(true));
    meets && !app_pattern(home, pattern)
}

/// The same for `p` as it's written, once its links are followed too.
pub(super) fn app_file(home: &Path, p: &Path) -> bool {
    app_reads(home, p) && app_reads(home, &on_disk(p))
}

/// Where `p`, outside `~/Library`, leads in it by a link.
pub(super) fn linked_library(home: &Path, p: &Path) -> Option<PathBuf> {
    let real = on_disk(p);
    (!in_library(home, p) && in_library(home, &real)).then_some(real)
}

impl TaskGuard<'_> {
    pub(super) fn outside(&self, p: &Path) -> Verdict {
        Verdict::Ask(self.leaving(format!("{} is outside {}.", p.display(), self.project())))
    }

    pub(super) fn library(&self, p: &Path) -> Verdict {
        Verdict::Deny(self.leaving(format!(
            "{} is in ~/Library, which threads never touch, but for reading Observatory's logs, \
             moments, pastes, desktop.json and permissions.json by name.",
            p.display()
        )))
    }

    /// Why a command that may name Observatory's folders in `~/Library`,
    /// where its keys are too, or that runs there, is refused: it's read as
    /// strictly as the limits read one (permissions_app.rs).
    pub(super) fn app_refusal(&self, command: &str) -> Option<String> {
        let mut text = command.to_lowercase();
        text.retain(|c| !matches!(c, '\'' | '"' | '\\'));
        let near = in_library(&self.home, &self.cwd)
            || command.contains("$'")
            || (text.contains("library")
                && (text.contains("observatory") || text.contains(['*', '?', '['])));
        near.then(|| library_refusal(&self.roots, &self.home, &self.cwd, command))?
    }
}

/// Whether every path the glob `pattern` can match is one a thread may read:
/// it's in a folder of those, written out, and no `..` follows.
pub(crate) fn app_pattern(home: &Path, pattern: &Path) -> bool {
    let plain = |c: &Component| !c.as_os_str().to_string_lossy().contains(['*', '?', '[']);
    let head: PathBuf = pattern.components().take_while(plain).collect();
    let in_folder = APP_DIRS.iter().any(|d| {
        (APP_DIR_FOLDERS.iter()).any(|f| head.starts_with(home.join("Library").join(d).join(f)))
    });
    // Nor one that can match `..`: `.*`, as macOS's bash reads it.
    let up = |c: Component| {
        let c = c.as_os_str().to_string_lossy();
        c == ".." || (c.starts_with('.') && c.contains(['*', '?', '[']))
    };
    in_folder && !pattern.components().any(up) && app_reads(home, &head)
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
    use super::{app_pattern, app_reads, in_library};
    use std::path::Path;

    const OURS: &str = "Application Support/dev.bazil.observatory";

    #[test]
    fn only_what_is_named_is_read() {
        let home = Path::new("/Users/you");
        let lib = home.join("Library");
        for dir in [OURS.to_string(), format!("{OURS}/dev")] {
            for ok in [
                "desktop.json",
                "permissions.json",
                "permission-log.jsonl",
                "usage-log.jsonl",
                "usage-log.1.jsonl",
                "moments",
                "moments/2026-12-03/moment.json",
                "pastes/paste-1.txt",
            ] {
                assert!(app_reads(home, &lib.join(&dir).join(ok)), "{dir}/{ok}");
            }
            for no in [
                "",
                "push-vapid.json",
                "push-vapid.tmp",
                "push-subscriptions.json",
                "push-subscriptions.tmp",
                "paired-devices.json",
                "paired-devices.tmp",
                "pair-offers.json",
                "pair-offers.tmp",
                "machine-tokens.json",
                "machine-tokens.json.tmp",
                "n8n-keys.json",
                "run-free-claude",
                "moments-old/x",
                "permissions.json.bak",
                "a-secret-added-later.json",
            ] {
                assert!(!app_reads(home, &lib.join(&dir).join(no)), "{dir}/{no}");
            }
        }
        for ok in [
            "Logs/Observatory Dev.log",
            "Logs/Observatory Dev live.log",
            "Logs/observatory-serve.log",
            "Caches/dev.bazil.observatory/daemon-start.log",
            "Caches/dev.bazil.observatory/dev/daemon-start.log",
        ] {
            assert!(app_reads(home, &lib.join(ok)), "{ok}");
        }
        for no in [
            "Application Support",
            "Application Support/ObservatoryPro/desktop.json",
            "Application Support/dev.bazil.observatory.other/desktop.json",
            "Application Support/Observatory Dev/import-backup/x/push-vapid.json",
            "Application Support/Google/Chrome/Default/Cookies",
            "Caches/dev.bazil.observatory/WebKit/x",
            "Keychains/login.keychain-db",
            "Logs",
            "Logs/ObservatoryPro.log",
            "Logs/DiagnosticReports/x.ips",
            "Preferences/dev.bazil.observatory.plist",
            "WebKit/dev.bazil.observatory/x",
        ] {
            assert!(!app_reads(home, &lib.join(no)), "{no}");
        }
        assert!(!app_reads(
            home,
            Path::new("/Library/Logs/observatory-serve.log")
        ));
    }

    #[test]
    fn a_glob_counts_only_inside_a_folder_thats_read() {
        let home = Path::new("/Users/you");
        let ours = home.join("Library").join(OURS);
        for ok in ["moments/*", "moments/*/moment.json", "dev/pastes/*.txt"] {
            assert!(app_pattern(home, &ours.join(ok)), "{ok}");
        }
        for no in [
            "*",
            "*.json",
            "push*",
            "permission*",
            "mom*/x",
            "d*/moments/x",
            "moments/*/../../push-vapid.json",
            "moments/.*/push-vapid.json",
        ] {
            assert!(!app_pattern(home, &ours.join(no)), "{no}");
        }
        for no in ["Logs/Observatory*", "Logs/*", "*/dev.bazil.observatory/x"] {
            assert!(!app_pattern(home, &home.join("Library").join(no)), "{no}");
        }
    }

    #[test]
    fn library_is_library_however_a_mac_spells_it() {
        let home = Path::new("/Users/you");
        for yes in [
            "/Users/you/Library/x",
            "/Users/you/library/Keychains",
            "/users/YOU/LIBRARY",
            "/System/Volumes/Data/Users/you/Library/x",
        ] {
            assert!(in_library(home, Path::new(yes)), "{yes}");
        }
        for no in ["/Users/you/Librarian", "/Users/you", "/Library/x"] {
            assert!(!in_library(home, Path::new(no)), "{no}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_with_a_link_in_it_isnt_read_whole() {
        let home = std::env::temp_dir().join(format!("obs-app-links-{}", std::process::id()));
        let ours = home.join("Library").join(OURS);
        let moment = ours.join("moments/one");
        std::fs::create_dir_all(&moment).unwrap();
        std::fs::write(moment.join("moment.json"), "{}").unwrap();
        assert!(app_reads(&home, &ours.join("moments")));
        std::os::unix::fs::symlink(ours.join("push-vapid.json"), moment.join("x")).unwrap();
        assert!(!app_reads(&home, &ours.join("moments")));
        assert!(!app_pattern(&home, &ours.join("moments/*/x")));
        std::fs::remove_dir_all(&home).unwrap();
    }
}
