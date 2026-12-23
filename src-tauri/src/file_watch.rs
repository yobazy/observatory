//! Watching a checkout's files for the windows with its file tree open. One
//! watcher a checkout, however many windows ask (a thread can be in a window
//! of its own), kept until the last of them stops or closes.

use crate::files::{checkout, skipped, FilesState};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Webview};

struct Watched<W> {
    /// Dropped, it stops.
    _watcher: W,
    /// The windows that want it, by label, each with the root as it asked
    /// for it: said back that way, so the app can tell which it is.
    by: HashMap<String, String>,
}

/// The checkouts being watched. `W` is the watcher, so tests need no files.
pub struct Watches<W = notify::RecommendedWatcher>(Mutex<HashMap<PathBuf, Watched<W>>>);

impl<W> Default for Watches<W> {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

impl<W> Watches<W> {
    /// `window` wants `root`, which it called `asked`. `start` makes the
    /// watcher when there isn't one.
    fn add(
        &self,
        root: &Path,
        window: &str,
        asked: String,
        start: impl FnOnce() -> Result<W, String>,
    ) -> Result<(), String> {
        let mut all = self.0.lock().unwrap();
        if !all.contains_key(root) {
            let watched = Watched {
                _watcher: start()?,
                by: HashMap::new(),
            };
            all.insert(root.to_path_buf(), watched);
        }
        if let Some(w) = all.get_mut(root) {
            w.by.insert(window.to_string(), asked);
        }
        Ok(())
    }

    /// `window` is done with `root`. True when no window wants it now.
    fn remove(&self, root: &Path, window: &str) -> bool {
        let mut all = self.0.lock().unwrap();
        if let Some(w) = all.get_mut(root) {
            w.by.remove(window);
            if !w.by.is_empty() {
                return false;
            }
        }
        all.remove(root);
        true
    }

    /// `window` closed, without its page saying what it was done with.
    pub fn window_gone(&self, window: &str) {
        self.0.lock().unwrap().retain(|_, w| {
            w.by.remove(window);
            !w.by.is_empty()
        });
    }

    /// What `root` was asked for as, each once.
    fn names(&self, root: &Path) -> Vec<String> {
        let all = self.0.lock().unwrap();
        let mut names: Vec<String> = all
            .get(root)
            .map(|w| w.by.values().cloned().collect())
            .unwrap_or_default();
        names.sort();
        names.dedup();
        names
    }
}

#[derive(Serialize, Clone)]
struct Changed {
    root: String,
}

/// Watch `root`: "files-changed" goes to the windows a moment after files
/// there change, once per burst.
/// `Webview`, as Tauri refuses a `WebviewWindow` while the in-app browser is open.
#[tauri::command]
pub fn watch_files<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    root: String,
    state: State<'_, Watches>,
) -> Result<(), String> {
    let asked = root.clone();
    let root = checkout(&root)?;
    state.add(&root, webview.label(), asked, || start(app, &root))
}

fn start<R: Runtime>(app: AppHandle<R>, root: &Path) -> Result<notify::RecommendedWatcher, String> {
    use notify::{RecursiveMode, Watcher};
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let skip = root.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        // node_modules churning isn't news; .git/index is (a commit, a stage).
        let news = event.paths.iter().any(|p| {
            let rel = p.strip_prefix(&skip).unwrap_or(p);
            let mut parts = rel.components().map(|c| c.as_os_str().to_string_lossy());
            match parts.next().as_deref() {
                Some(".git") => rel.ends_with("index") || rel.ends_with("HEAD"),
                Some(first) => !skipped(first) && !parts.any(|p| skipped(&p)),
                None => false,
            }
        });
        if news {
            let _ = tx.send(());
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    let watched = root.to_path_buf();
    std::thread::spawn(move || {
        // Ends when the watcher is dropped and the sender with it.
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(250));
            while rx.try_recv().is_ok() {}
            app.state::<FilesState>().forget(&watched);
            // Every window's page hears it, whichever it's sent to.
            for root in app.state::<Watches>().names(&watched) {
                let _ = app.emit_to("main", "files-changed", Changed { root });
            }
        }
    });
    Ok(watcher)
}

#[tauri::command]
pub fn unwatch_files<R: Runtime>(
    webview: Webview<R>,
    root: String,
    state: State<'_, Watches>,
    files: State<'_, FilesState>,
) {
    if let Ok(root) = std::fs::canonicalize(&root) {
        if state.remove(&root, webview.label()) {
            files.forget(&root);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    /// Watches whose watchers are only counted: one is alive per clone.
    fn counted() -> (Watches<Arc<()>>, Arc<()>) {
        (Watches::default(), Arc::new(()))
    }

    #[test]
    fn one_window_closing_its_tree_leaves_the_others_watched() {
        let (all, one) = counted();
        let root = Path::new("/repo");
        all.add(root, "main", "/repo".into(), || Ok(one.clone()))
            .unwrap();
        all.add(root, "thread-1", "/link".into(), || panic!("a second one"))
            .unwrap();
        assert_eq!(all.names(root), ["/link", "/repo"]);
        assert!(!all.remove(root, "thread-1"));
        assert_eq!(Arc::strong_count(&one), 2, "still watching");
        assert_eq!(all.names(root), ["/repo"]);
        assert!(all.remove(root, "main"));
        assert_eq!(Arc::strong_count(&one), 1, "stopped with the last");
    }

    #[test]
    fn a_window_that_closed_stops_only_what_it_alone_had() {
        let (all, one) = counted();
        for (root, window) in [("/a", "main"), ("/a", "thread-1"), ("/b", "thread-1")] {
            all.add(Path::new(root), window, root.into(), || Ok(one.clone()))
                .unwrap();
        }
        all.window_gone("thread-1");
        assert_eq!(all.names(Path::new("/a")), ["/a"]);
        assert!(all.names(Path::new("/b")).is_empty());
        assert_eq!(Arc::strong_count(&one), 2);
    }

    #[test]
    fn a_page_that_reloaded_and_asked_again_stops_with_one_stop() {
        let (all, one) = counted();
        let root = Path::new("/repo");
        for _ in 0..2 {
            all.add(root, "main", "/repo".into(), || Ok(one.clone()))
                .unwrap();
        }
        assert!(all.remove(root, "main"));
        assert_eq!(Arc::strong_count(&one), 1);
    }
}
