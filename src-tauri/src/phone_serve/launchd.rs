//! The LaunchAgent on a Mac: the one scripts/serve-mac.sh installs, same
//! label and log, so the switch and the script look after the same server.

use super::{label, plist, Service, MARKER};
use std::path::PathBuf;
use std::process::{Command, Stdio};

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_default()
}

fn plist_path(port: u16) -> PathBuf {
    home()
        .join("Library/LaunchAgents")
        .join(format!("{}.plist", label(port)))
}

fn domain() -> String {
    let uid = Command::new("/usr/bin/id")
        .arg("-u")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    format!("gui/{uid}")
}

fn launchctl(args: &[&str]) -> Result<(), String> {
    let out = Command::new("/bin/launchctl")
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Couldn't run launchctl: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn state(port: u16) -> Service {
    let path = plist_path(port);
    let text = std::fs::read_to_string(&path).ok();
    let name = label(port);
    let active = text.is_some() && launchctl(&["print", &format!("{}/{name}", domain())]).is_ok();
    Service {
        kind: "launchd",
        present: text.is_some(),
        // The label is Observatory's: the switch looks after serve-mac.sh's
        // agent as its own.
        ours: text.is_some(),
        by_script: text.as_deref().is_some_and(|t| !t.contains(MARKER)),
        active,
        program: text.as_deref().and_then(super::plist_program),
        name,
    }
}

pub fn install(port: u16, argv: &[String], env: &[(String, String)]) -> Result<(), String> {
    let path = plist_path(port);
    let log = home().join("Library/Logs/observatory-serve.log");
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, plist(&label(port), argv, env, &log)).map_err(|e| e.to_string())?;
    let p = path.display().to_string();
    let _ = launchctl(&["bootout", &domain(), &p]);
    launchctl(&["bootstrap", &domain(), &p]).map_err(|e| format!("launchd didn't start it: {e}"))
}

pub fn uninstall(port: u16) -> Result<(), String> {
    let path = plist_path(port);
    let _ = launchctl(&["bootout", &domain(), &path.display().to_string()]);
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
