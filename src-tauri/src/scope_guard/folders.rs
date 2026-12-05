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
pub(super) const MOMENTS: &str = "Library/Application Support/dev.bazil.observatory/moments";
/// Folders a thread writes scratch files to without asking.
pub(super) const TEMP_DIRS: &[&str] = &[
    "/tmp",
    "/private/tmp",
    "/var/folders",
    "/private/var/folders",
    "/dev",
];
