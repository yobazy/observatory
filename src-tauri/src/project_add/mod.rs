//! Add a project (S88): clone one from a URL, make a new one, or find the
//! repos in a folder, for the app's dialog (AddProjectDialog.tsx). The same
//! commands answer in `observatory serve` (serve/commands.rs), so the web
//! build and the Mac's "On pc" reach them too. Adding the folder as a
//! project stays nebula's own AddProject.
//!
//! A clone runs as a job the dialog polls (`clone_poll`) and can stop
//! (`clone_cancel`): polling works the same over Tauri and over a socket.

pub mod clone;
pub mod create;
pub mod scan;

use clone::{CloneJob, CloneState};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

fn jobs() -> &'static Mutex<HashMap<String, Arc<CloneJob>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<CloneJob>>>> = OnceLock::new();
    JOBS.get_or_init(Default::default)
}

// The app's commands, called by name from the serve too. Async, so none of
// them runs on the app's main thread.

/// Start cloning `url` into `parent/name`; resolves at once with the job's id.
#[tauri::command]
pub async fn clone_start(url: String, parent: PathBuf, name: String) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = format!("clone-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let job = Arc::new(CloneJob::default());
    jobs().lock().unwrap().insert(id.clone(), job.clone());
    std::thread::spawn(move || {
        let _ = clone::clone_into(&url, &parent, &name, &job);
    });
    id
}

/// Where clone `id` stands. Once it's read as done, the job is forgotten.
#[tauri::command]
pub async fn clone_poll(id: String) -> Result<CloneState, String> {
    let mut all = jobs().lock().unwrap();
    let job = all.get(&id).ok_or_else(|| format!("No clone {id}."))?;
    let state = job.state();
    if state.done {
        all.remove(&id);
    }
    Ok(state)
}

#[tauri::command]
pub async fn clone_cancel(id: String) {
    if let Some(job) = jobs().lock().unwrap().get(&id) {
        job.cancel();
    }
}

/// A new repository at `parent/name` with an empty first commit (create.rs).
#[tauri::command]
pub async fn create_project(parent: PathBuf, name: String) -> Result<PathBuf, String> {
    tauri::async_runtime::spawn_blocking(move || create::create_in(&parent, &name, &[]))
        .await
        .map_err(|e| e.to_string())?
}

/// The repositories in a folder that isn't one (scan.rs).
#[tauri::command]
pub async fn scan_repos(path: PathBuf) -> Result<scan::RepoScan, String> {
    tauri::async_runtime::spawn_blocking(move || scan::scan_repos(&path))
        .await
        .map_err(|e| e.to_string())?
}
