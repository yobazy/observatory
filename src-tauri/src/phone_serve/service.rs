//! The phone's server as a service the system keeps up (S74): the switch in
//! Settings › Machines › This Mac hands `observatory serve` to launchd on a
//! Mac (the LaunchAgent scripts/serve-mac.sh installs, same label) and to a
//! systemd user unit on Linux. They restart it when it crashes and start it
//! at login, so it outlives the window and the app; only the switch (or
//! `serve-mac.sh --stop`) stops it. A unit the app didn't write (pc's
//! hand-written `observatory-serve.service`) is never changed or removed.

use std::path::{Path, PathBuf};

/// Put in what the switch writes, so it knows its own on Linux.
pub const MARKER: &str = "Written by Observatory: Settings > Machines > This Mac";
pub const DEFAULT_PORT: u16 = 7420;

/// How the server is started: what goes after `observatory`.
#[derive(Debug, Default, Clone)]
pub struct Plan {
    pub exe: PathBuf,
    pub port: u16,
    /// The web build; none means `--no-web`, the iPhone app only.
    pub web: Option<PathBuf>,
    pub owner: String,
    pub name: String,
    /// `pc=https://pc.<tailnet>:7443`, when this isn't pc.
    pub peer: Option<String>,
    pub whisper: Option<String>,
    pub updates: Option<PathBuf>,
}

pub fn args(p: &Plan) -> Vec<String> {
    let mut a: Vec<String> = vec!["serve".into(), "--port".into(), p.port.to_string()];
    match &p.web {
        Some(w) => a.extend(["--web".into(), w.display().to_string()]),
        None => a.push("--no-web".into()),
    }
    a.extend([
        "--owner".into(),
        p.owner.clone(),
        "--name".into(),
        p.name.clone(),
    ]);
    if let Some(peer) = &p.peer {
        a.extend(["--peer".into(), peer.clone()]);
    }
    if let Some(w) = &p.whisper {
        a.extend(["--whisper".into(), w.clone()]);
    }
    if let Some(u) = &p.updates {
        a.extend(["--updates".into(), u.display().to_string()]);
    }
    a
}

/// What the server needs from the app's environment: where the daemon and
/// the app's folders are (the sandbox moves them), the agents' folders, git.
const PASSED: [&str; 11] = [
    "NEBULA_RUNTIME_DIR",
    "NEBULA_DATA_DIR",
    "NEBULA_AGENT_CMD",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "XDG_STATE_HOME",
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
    "GIT_CONFIG_GLOBAL",
    "OBSERVATORY_CLAUDE_USAGE_URL",
];

/// The service's environment: the login shell's PATH (git, gh, curl), then
/// those of `PASSED` the app has.
pub fn env_for(get: impl Fn(&str) -> Option<String>, path: &str) -> Vec<(String, String)> {
    let mut env = vec![("PATH".to_string(), path.to_string())];
    env.extend(
        PASSED
            .iter()
            .filter_map(|k| get(k).filter(|v| !v.is_empty()).map(|v| (k.to_string(), v))),
    );
    env
}

/// The LaunchAgent's label: serve-mac.sh's for the usual port, its own for
/// another (the sandbox), so the two never meet.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn label(port: u16) -> String {
    if port == DEFAULT_PORT {
        "dev.bazil.observatory.serve".into()
    } else {
        format!("dev.bazil.observatory.serve-{port}")
    }
}

/// The systemd user unit, named as docs/SERVE.md names it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn unit_name(port: u16) -> String {
    if port == DEFAULT_PORT {
        "observatory-serve.service".into()
    } else {
        format!("observatory-serve-{port}.service")
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn plist(label: &str, argv: &[String], env: &[(String, String)], log: &Path) -> String {
    let args: String = argv
        .iter()
        .map(|a| format!("    <string>{}</string>\n", xml(a)))
        .collect();
    let vars: String = env
        .iter()
        .map(|(k, v)| format!("    <key>{}</key><string>{}</string>\n", xml(k), xml(v)))
        .collect();
    let log = xml(&log.display().to_string());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- {MARKER} -->
<plist version="1.0"><dict>
  <key>Label</key><string>{label}</string>
  <key>ProgramArguments</key><array>
{args}  </array>
  <key>EnvironmentVariables</key><dict>
{vars}  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>{log}</string>
  <key>StandardOutPath</key><string>{log}</string>
</dict></plist>
"#,
        label = xml(label),
    )
}

/// One word of a unit file's command line or Environment=, quoted so spaces,
/// quotes, `%` and `$` mean themselves.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn systemd_quote(s: &str) -> String {
    let inner = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%")
        .replace('$', "$$");
    format!("\"{inner}\"")
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn unit(argv: &[String], env: &[(String, String)]) -> String {
    let exec: Vec<String> = argv.iter().map(|a| systemd_quote(a)).collect();
    let vars: String = env
        .iter()
        .map(|(k, v)| format!("Environment={}\n", systemd_quote(&format!("{k}={v}"))))
        .collect();
    format!(
        "# {MARKER}. The switch there removes it.\n\
         [Unit]\n\
         Description=Observatory for the phone, on the tailnet\n\
         After=network-online.target\n\
         \n\
         [Service]\n\
         ExecStart={}\n\
         {vars}\
         Restart=always\n\
         RestartSec=2\n\
         \n\
         [Install]\n\
         WantedBy=default.target\n",
        exec.join(" ")
    )
}

/// `systemctl show -p …`'s `Key=value` lines.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn show_value<'a>(text: &'a str, key: &str) -> &'a str {
    text.lines()
        .find_map(|l| l.strip_prefix(key).and_then(|r| r.strip_prefix('=')))
        .unwrap_or("")
        .trim()
}

/// The service as the system has it.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    /// "launchd", "systemd", or "none" where neither is there.
    pub kind: &'static str,
    pub name: String,
    /// Installed (a plist, or a unit systemd has loaded).
    pub present: bool,
    /// The switch may change it: the app wrote it, or on a Mac serve-mac.sh
    /// did (the same label).
    pub ours: bool,
    /// scripts/serve-mac.sh wrote it, not the app.
    pub by_script: bool,
    /// Running, or about to be.
    pub active: bool,
    /// The binary it runs, when the app or serve-mac.sh wrote it.
    pub program: Option<String>,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn unxml(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}

/// The first of a LaunchAgent's ProgramArguments: the binary it runs.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn plist_program(text: &str) -> Option<String> {
    let (_, rest) = text.split_once("<key>ProgramArguments</key>")?;
    let (_, rest) = rest.split_once("<string>")?;
    let (arg, _) = rest.split_once("</string>")?;
    Some(unxml(arg.trim()))
}

/// The first word of a unit's ExecStart, unquoted as `systemd_quote` quotes it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn unit_program(text: &str) -> Option<String> {
    let line = text.lines().find_map(|l| l.strip_prefix("ExecStart="))?;
    let word = match line.strip_prefix('"') {
        Some(rest) => {
            let mut out = String::new();
            let mut chars = rest.chars();
            while let Some(c) = chars.next() {
                match c {
                    '\\' => out.extend(chars.next()),
                    '"' => break,
                    c => out.push(c),
                }
            }
            out.replace("%%", "%").replace("$$", "$")
        }
        None => line.split_whitespace().next()?.to_string(),
    };
    Some(word).filter(|w| !w.is_empty())
}

/// Whether the server must be run from a copy: a cargo build (the sandbox,
/// a clone) changes under it on the next build or branch switch, as
/// serve-mac.sh copies its build. An installed app's binary stays put.
pub fn needs_copy(exe: &Path, debug: bool) -> bool {
    debug
        || exe
            .components()
            .any(|c| c.as_os_str().to_string_lossy().ends_with("target"))
}

/// The web build to serve: one bundled beside the app, the clone's (a dev
/// build), or the one serve-mac.sh installed; none, and only the iPhone app
/// connects.
pub fn web_dir(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates
        .iter()
        .find(|d| d.join("index.html").is_file())
        .cloned()
}

#[cfg(target_os = "macos")]
#[path = "launchd.rs"]
mod system;

#[cfg(target_os = "linux")]
#[path = "systemd.rs"]
mod system;

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
mod system {
    use super::*;
    pub fn state(port: u16) -> Service {
        Service {
            kind: "none",
            name: label(port),
            ..Service::default()
        }
    }
    pub fn install(_: u16, _: &[String], _: &[(String, String)]) -> Result<(), String> {
        Err("Only a Mac or Linux runs the phone's server from here.".into())
    }
    pub fn uninstall(_: u16) -> Result<(), String> {
        Ok(())
    }
}

pub use system::{install, state, uninstall};
