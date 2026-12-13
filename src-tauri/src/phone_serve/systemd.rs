//! A systemd user unit on Linux. The app writes it into its own data
//! folder and links it in with `systemctl --user enable <path>`, so systemd
//! finds it wherever the app's folders are; `disable` takes the links away.
//! A unit by that name the app didn't write (one set up by hand, as pc's
//! is) is left alone.

use super::{show_value, unit, unit_name, Service, MARKER};
use std::path::PathBuf;
use std::process::{Command, Stdio};

fn systemctl(args: &[&str]) -> Result<String, String> {
    let out = Command::new("systemctl")
        .arg("--user")
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Couldn't run systemctl: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

fn unit_path(port: u16) -> Result<PathBuf, String> {
    Ok(crate::app_dirs::data_dir()?
        .join("serve")
        .join(unit_name(port)))
}

pub fn state(port: u16) -> Service {
    let name = unit_name(port);
    let Ok(show) = systemctl(&[
        "show",
        "-p",
        "LoadState",
        "-p",
        "ActiveState",
        "-p",
        "FragmentPath",
        &name,
    ]) else {
        return Service {
            kind: "none",
            name,
            ..Service::default()
        };
    };
    let present = show_value(&show, "LoadState") == "loaded";
    let fragment = show_value(&show, "FragmentPath");
    let text = std::fs::read_to_string(fragment).ok().filter(|_| present);
    let ours = text.as_deref().is_some_and(|t| t.contains(MARKER));
    Service {
        kind: "systemd",
        present,
        ours,
        by_script: false,
        active: present
            && matches!(
                show_value(&show, "ActiveState"),
                "active" | "activating" | "reloading"
            ),
        program: text
            .as_deref()
            .filter(|_| ours)
            .and_then(super::unit_program),
        name,
    }
}

pub fn install(port: u16, argv: &[String], env: &[(String, String)]) -> Result<(), String> {
    let s = state(port);
    if s.kind == "none" {
        return Err("This machine has no systemd user session to keep the server running.".into());
    }
    if s.present && !s.ours {
        return Err(format!(
            "{} is set up by hand here; start it with `systemctl --user start {}`.",
            s.name, s.name
        ));
    }
    let path = unit_path(port)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, unit(argv, env)).map_err(|e| e.to_string())?;
    let _ = systemctl(&["daemon-reload"]);
    let p = path.display().to_string();
    systemctl(&["enable", "--now", &p]).map_err(|e| format!("systemd didn't start it: {e}"))?;
    // A unit already running (the switch on again) picks up the new file.
    systemctl(&["restart", &unit_name(port)]).map(|_| ())
}

pub fn uninstall(port: u16) -> Result<(), String> {
    let s = state(port);
    if !s.present {
        return Ok(());
    }
    if !s.ours {
        return Err(format!(
            "{} was set up by hand; stop it with `systemctl --user disable --now {}`.",
            s.name, s.name
        ));
    }
    systemctl(&["disable", "--now", &s.name])?;
    if let Ok(path) = unit_path(port) {
        let _ = std::fs::remove_file(path);
    }
    let _ = systemctl(&["daemon-reload"]);
    Ok(())
}
