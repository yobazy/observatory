//! Folders outside its project a task thread uses without asking: the
//! system's and the toolchains' to read, scratch folders to write too.
//! Note folders are in `notes.rs`.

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
/// Where Observatory saves marked moments (⇧⌘M), under your home. A moment
/// task's prompt points its thread here, so reading it doesn't count as
/// touching `~/Library`.
const MOMENTS: &str = "Library/Application Support/dev.bazil.observatory/moments";
/// Where long pastes from the Read view's reply box are saved (pastes.rs),
/// the installed app's and a debug build's: a reply carries one's path, so
/// reading it doesn't count as touching `~/Library` either.
const PASTES: &[&str] = &[
    "Library/Application Support/dev.bazil.observatory/pastes",
    "Library/Application Support/dev.bazil.observatory/dev/pastes",
];

/// Whether `p` is one of Observatory's own files a thread may read without
/// asking: a marked moment, or a long paste a reply pointed it at.
pub(super) fn app_reads(home: &std::path::Path, p: &std::path::Path) -> bool {
    p.starts_with(home.join(MOMENTS)) || PASTES.iter().any(|d| p.starts_with(home.join(d)))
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
    use super::app_reads;
    use std::path::Path;

    #[test]
    fn a_thread_reads_a_paste_its_reply_pointed_at_but_nothing_else_of_the_apps() {
        let home = Path::new("/Users/you");
        let app = Path::new("/Users/you/Library/Application Support/dev.bazil.observatory");
        for ok in [
            "pastes/agent-1/paste-1.txt",
            "dev/pastes/agent-1/paste-1.txt",
            "moments/2026-12-03/moment.json",
        ] {
            assert!(app_reads(home, &app.join(ok)), "{ok}");
        }
        for no in ["desktop.json", "dev/desktop.json", "pastesx/a.txt"] {
            assert!(!app_reads(home, &app.join(no)), "{no}");
        }
    }
}
