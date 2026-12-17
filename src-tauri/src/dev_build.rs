// Read the same markers as scripts/dev-app.sh status. Never run code from
// the updater's worktree, which can change while this app is running.
use std::{fs, path::Path, process::Command};

#[derive(serde::Serialize)]
pub(crate) struct Status {
    import_result: Option<String>,
    installed: Option<String>,
    waiting: Option<String>,
    failed: Option<String>,
    automatic: Option<bool>,
    log: String,
}

fn read_status(state: &Path, installed: bool) -> Status {
    let marker = |name| {
        fs::read_to_string(state.join(name))
            .ok()
            .map(|s| s.trim().to_owned())
    };
    Status {
        import_result: marker("import-result"),
        installed: installed.then(|| marker("installed")).flatten(),
        waiting: state
            .join("staged/Observatory Dev.app")
            .is_dir()
            .then(|| marker("built"))
            .flatten(),
        failed: marker("failed"),
        automatic: None,
        log: String::new(),
    }
}

#[tauri::command]
pub(crate) async fn dev_build_status() -> Result<Option<Status>, String> {
    if !cfg!(all(target_os = "macos", feature = "dev-channel")) {
        return Ok(None);
    }
    let library = dirs::home_dir()
        .ok_or("Missing home directory")?
        .join("Library");
    let mut status = read_status(
        &library.join("Application Support/Observatory Dev"),
        Path::new("/Applications/Observatory Dev.app").is_dir(),
    );
    status.automatic = Command::new("/bin/launchctl")
        .args(["list", "dev.bazil.observatory.devbuild"])
        .output()
        .ok()
        .map(|out| out.status.success());
    if let Ok(out) = Command::new("/usr/bin/tail")
        .args(["-n", "5"])
        .arg(library.join("Logs/Observatory Dev.log"))
        .output()
    {
        status.log = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    }
    Ok(Some(status))
}

#[tauri::command]
pub(crate) async fn import_and_restart(window: tauri::WebviewWindow) -> Result<(), String> {
    use std::io::{BufRead, BufReader};
    use std::process::Stdio;
    use tauri::Manager;

    if !cfg!(all(target_os = "macos", feature = "dev-channel")) || window.label() != "main" {
        return Err("Only available in Observatory Dev".into());
    }
    let mut helper = Command::new("/bin/bash")
        .args([
            "-c",
            include_str!("../../scripts/dev-app.sh"),
            "dev-app",
            "import-restart",
        ])
        .arg(std::process::id().to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(helper.stdout.take().unwrap())
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    if line.trim() != "ready" {
        let _ = helper.wait();
        return Err(if line.is_empty() {
            "Could not start import.".into()
        } else {
            line.trim().into()
        });
    }
    window.app_handle().exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_marker_survives_install_but_waiting_does_not() {
        let state = std::env::temp_dir().join(format!("observatory-dev-{}", std::process::id()));
        fs::create_dir(&state).unwrap();
        let stage = state.join("staged/Observatory Dev.app");
        fs::create_dir_all(&stage).unwrap();
        fs::write(state.join("built"), "abc1234\n").unwrap();
        assert_eq!(
            read_status(&state, true).waiting.as_deref(),
            Some("abc1234")
        );
        fs::remove_dir(stage).unwrap();
        assert!(read_status(&state, true).waiting.is_none());
        fs::remove_dir_all(state).unwrap();
    }
}
