//! Keep awake (the status bar's coffee cup): holds `caffeinate -i` while the
//! app asks, so the Mac doesn't idle-sleep under working agents. `-w` ties
//! it to this process, so it never outlives the app.

use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

static HOLD: Mutex<Option<Child>> = Mutex::new(None);

/// Starts or stops the hold; returns whether it's held now.
#[tauri::command]
pub fn keep_awake(on: bool) -> Result<bool, String> {
    let mut hold = HOLD.lock().map_err(|e| e.to_string())?;
    // One that exited on its own (killed from outside) counts as gone.
    if let Some(child) = hold.as_mut() {
        if !matches!(child.try_wait(), Ok(None)) {
            *hold = None;
        }
    }
    match (on, hold.take()) {
        (true, Some(child)) => *hold = Some(child),
        (true, None) => {
            let child = Command::new("/usr/bin/caffeinate")
                .args(["-i", "-w", &std::process::id().to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Couldn't start caffeinate: {e}"))?;
            *hold = Some(child);
        }
        (false, Some(mut child)) => {
            let _ = child.kill();
            let _ = child.wait();
        }
        (false, None) => {}
    }
    Ok(hold.is_some())
}
