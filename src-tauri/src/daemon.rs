//! The one connection to the nebula daemon: version handshake, a writer task
//! fed by `send`, and a reader task that forwards every `ServerEvent` to the
//! webview. PTY bytes travel on their own event as base64 so the webview never
//! sees a JSON array of numbers.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use nebula_core::codec::{read_frame, write_frame};
use nebula_core::{paths, ClientRequest, ServerEvent, SessionRef, PROTOCOL_VERSION};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Webview};
use tokio::net::UnixStream;
use tokio::sync::{mpsc, Mutex};

pub const EVENT: &str = "nebula://event";
pub const PTY: &str = "nebula://pty";
pub const LINK: &str = "nebula://link";

/// Where a connection's events go: the app's webview, or one web client of
/// `observatory serve` (serve/).
pub trait Sink: Send + Sync + 'static {
    fn emit(&self, event: &str, payload: Value);
}

impl<R: Runtime> Sink for AppHandle<R> {
    fn emit(&self, event: &str, payload: Value) {
        let _ = Emitter::emit(self, event, payload);
    }
}

fn emit(sink: &dyn Sink, event: &str, payload: impl Serialize) {
    if let Ok(payload) = serde_json::to_value(payload) {
        sink.emit(event, payload);
    }
}

#[derive(Default)]
pub struct DaemonState {
    tx: Arc<Mutex<Option<mpsc::Sender<ClientRequest>>>>,
    /// The connection's reader, to stop when a new connection replaces it.
    reader: std::sync::Mutex<Option<tokio::task::AbortHandle>>,
}

impl DaemonState {
    /// Stop reading and drop the connection, as when its client goes.
    pub async fn close(&self) {
        if let Some(reader) = self.reader.lock().ok().and_then(|mut r| r.take()) {
            reader.abort();
        }
        *self.tx.lock().await = None;
    }
}

/// Each window's own connection, by its label: the main window's, and one
/// for every thread in a window of its own (thread_window.rs).
#[derive(Default)]
pub struct Links(std::sync::Mutex<HashMap<String, Arc<DaemonState>>>);

impl Links {
    fn of(&self, label: &str) -> Arc<DaemonState> {
        let mut links = self.0.lock().unwrap_or_else(|e| e.into_inner());
        links.entry(label.to_string()).or_default().clone()
    }

    /// The connection of a window that's gone, to close.
    pub fn take(&self, label: &str) -> Option<Arc<DaemonState>> {
        let mut links = self.0.lock().unwrap_or_else(|e| e.into_inner());
        links.remove(label)
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum LinkState {
    Connected { daemon_pid: u32 },
    Disconnected { reason: String },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyChunk {
    session: SessionRef,
    /// True for the ring replay that follows an Attach: the terminal resets first.
    replay: bool,
    seq: u64,
    data: String,
}

/// Connect, handshake and subscribe. The Snapshot and every delta after it
/// arrive on `nebula://event`. Already connected, it refuses, unless asked to
/// `replace` the connection: a reloaded webview missed the Snapshot, and
/// subscribing again on the same connection would send every delta twice.
#[tauri::command]
pub async fn connect(
    webview: Webview,
    links: State<'_, Links>,
    replace: Option<bool>,
) -> Result<u32, String> {
    let app = webview.app_handle().clone();
    let label = webview.label();
    let sink: Arc<dyn Sink> = if crate::thread_window::is_one(label) {
        Arc::new(crate::thread_window::WindowSink {
            app,
            label: label.to_string(),
        })
    } else {
        Arc::new(app)
    };
    open(sink, &links.of(label), replace.unwrap_or(false)).await
}

/// A new connection to the daemon, past its handshake, and the daemon's pid.
pub async fn dial() -> Result<(UnixStream, u32), String> {
    let sock = paths::socket_path();
    let mut stream = UnixStream::connect(&sock)
        .await
        .map_err(|e| format!("No nebula daemon is listening on {} ({e}).", sock.display()))?;
    write_frame(
        &mut stream,
        &ClientRequest::Hello {
            protocol_version: PROTOCOL_VERSION,
        },
    )
    .await
    .map_err(|e| e.to_string())?;
    let daemon_pid = match read_frame::<ServerEvent, _>(&mut stream).await {
        Ok(Some(ServerEvent::HelloOk { daemon_pid, .. })) => daemon_pid,
        Ok(Some(ServerEvent::Incompatible {
            daemon_protocol_version,
        })) => {
            return Err(format!(
            "The daemon speaks protocol v{daemon_protocol_version}, this app v{PROTOCOL_VERSION}. \
                 Update whichever of the two is older."
        ))
        }
        Ok(other) => return Err(format!("Unexpected handshake reply: {other:?}")),
        Err(e) => return Err(e.to_string()),
    };
    Ok((stream, daemon_pid))
}

/// What `connect` does, with the events going to `sink`.
pub async fn open(sink: Arc<dyn Sink>, state: &DaemonState, replace: bool) -> Result<u32, String> {
    let mut slot = state.tx.lock().await;
    if slot.as_ref().is_some_and(|tx| !tx.is_closed()) {
        if !replace {
            return Err("already connected".into());
        }
        // Stopping the reader first keeps it from reporting this as a lost
        // connection; dropping the sender ends the writer and the socket.
        if let Some(reader) = state.reader.lock().map_err(|e| e.to_string())?.take() {
            reader.abort();
        }
        *slot = None;
    }

    let (stream, daemon_pid) = dial().await?;
    let (mut read_half, mut write_half) = stream.into_split();
    let (tx, mut rx) = mpsc::channel::<ClientRequest>(256);

    tokio::spawn(async move {
        while let Some(req) = rx.recv().await {
            if write_frame(&mut write_half, &req).await.is_err() {
                break;
            }
        }
    });

    let reader_sink = sink.clone();
    let reader_slot = state.tx.clone();
    let reader = tokio::spawn(async move {
        let reason = loop {
            match read_frame::<ServerEvent, _>(&mut read_half).await {
                Ok(Some(event)) => forward(&*reader_sink, event),
                Ok(None) => break "The daemon closed the connection.".to_string(),
                Err(e) => break format!("Lost the daemon connection: {e}"),
            }
        };
        // Dropping the sender ends the writer task and lets `connect` retry.
        *reader_slot.lock().await = None;
        emit(&*reader_sink, LINK, LinkState::Disconnected { reason });
    });

    *state.reader.lock().map_err(|e| e.to_string())? = Some(reader.abort_handle());

    tx.send(ClientRequest::Subscribe)
        .await
        .map_err(|e| e.to_string())?;
    *slot = Some(tx);
    emit(&*sink, LINK, LinkState::Connected { daemon_pid });
    Ok(daemon_pid)
}

fn forward(sink: &dyn Sink, event: ServerEvent) {
    let chunk = match event {
        ServerEvent::Scrollback {
            session,
            base_seq,
            data,
        } => PtyChunk {
            session,
            replay: true,
            seq: base_seq,
            data: B64.encode(data),
        },
        ServerEvent::Output { session, seq, data } => PtyChunk {
            session,
            replay: false,
            seq,
            data: B64.encode(data),
        },
        // A run terminal's latest output (runs.ts reads its address off it).
        // Its bytes would serialize as a JSON array of numbers, so they go
        // as base64 like the PTY stream does.
        ServerEvent::OutputTail {
            req_id,
            session,
            tail,
        } => {
            let tail = tail.map(|t| {
                serde_json::json!({
                    "cols": t.cols,
                    "rows": t.rows,
                    "end_seq": t.end_seq,
                    "data": B64.encode(t.data),
                })
            });
            sink.emit(
                EVENT,
                serde_json::json!({ "OutputTail": { "req_id": req_id, "session": session, "tail": tail } }),
            );
            return;
        }
        other => {
            emit(sink, EVENT, other);
            return;
        }
    };
    emit(sink, PTY, chunk);
}

async fn sender(state: &DaemonState) -> Result<mpsc::Sender<ClientRequest>, String> {
    state
        .tx
        .lock()
        .await
        .clone()
        .filter(|tx| !tx.is_closed())
        .ok_or_else(|| "Not connected to the nebula daemon.".to_string())
}

/// Any `ClientRequest`, in serde's externally tagged JSON shape
/// (`{"CreateAgent": {...}}`, `"Subscribe"`).
#[tauri::command]
pub async fn send(webview: Webview, request: Value, links: State<'_, Links>) -> Result<(), String> {
    send_to(&links.of(webview.label()), request).await
}

pub async fn send_to(state: &DaemonState, request: Value) -> Result<(), String> {
    let req: ClientRequest =
        serde_json::from_value(request).map_err(|e| format!("Malformed request: {e}"))?;
    sender(state)
        .await?
        .send(req)
        .await
        .map_err(|e| e.to_string())
}

/// Keystrokes for an attached session, as the text xterm.js produced.
#[tauri::command]
pub async fn send_input(
    webview: Webview,
    session: SessionRef,
    data: String,
    links: State<'_, Links>,
) -> Result<(), String> {
    input_to(&links.of(webview.label()), session, data).await
}

pub async fn input_to(
    state: &DaemonState,
    session: SessionRef,
    data: String,
) -> Result<(), String> {
    let req = ClientRequest::Input {
        session,
        data: data.into_bytes(),
    };
    sender(state)
        .await?
        .send(req)
        .await
        .map_err(|e| e.to_string())
}

/// Why the daemon didn't start, for the startup gate (DaemonGate.tsx).
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StartError {
    /// An older daemon holds the lock but can't be reached (stale.rs).
    Stale(crate::stale::StaleDaemon),
    Failed {
        message: String,
    },
}

/// How long a new daemon gets to fail before it counts as started: one that
/// can't take the lock or bind its socket quits well inside this.
const START_GRACE: std::time::Duration = std::time::Duration::from_millis(1500);

/// The line of a failed start's stderr worth showing: anyhow's `Error: …`
/// when there is one, else the last line that isn't the interactive shell's
/// own noise.
fn start_failure(stderr: &str) -> Option<String> {
    let noise = |l: &str| {
        l.contains("no job control")
            || l.contains("can't set tty")
            || l.contains("Inappropriate ioctl")
            || l.starts_with("Last login")
            || l.starts_with("Restored session")
            || l.starts_with("Saving session")
    };
    let lines: Vec<&str> = stderr
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !noise(l))
        .collect();
    lines
        .iter()
        .rev()
        .find_map(|l| l.strip_prefix("Error: "))
        .or(lines.last().copied())
        .map(String::from)
}

/// Start `nebula daemon` through the user's interactive login shell, so it
/// gets the PATH a terminal would (a Finder-launched app has almost none),
/// in a session of its own so it outlives this app. Waits START_GRACE to
/// see it stay up, and says why when it doesn't.
pub fn spawn_daemon() -> Result<(), StartError> {
    let failed = |message: String| StartError::Failed { message };
    // stderr goes to a file, not a pipe: a daemon that stays up keeps it, and
    // a pipe this app stops reading would fail its writes.
    let log = crate::app_dirs::cache_dir()
        .map_err(failed)?
        .join("daemon-start.log");
    spawn_logged(&log)
}

/// `exec <nebula> daemon` in `shell`, with what of `vars` isn't only this
/// app's (daemon_env.rs): threads get the daemon's environment.
fn daemon_command(
    shell: &str,
    nebula: &str,
    vars: impl IntoIterator<Item = (OsString, OsString)>,
) -> std::process::Command {
    use std::os::unix::process::CommandExt;
    let mut cmd = std::process::Command::new(shell);
    cmd.args(["-l", "-i", "-c", &format!("exec {nebula} daemon")])
        .env_clear()
        .envs(crate::daemon_env::for_daemon(vars))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null());
    unsafe {
        cmd.pre_exec(|| {
            extern "C" {
                fn setsid() -> i32;
            }
            if setsid() < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    cmd
}

/// `spawn_daemon`, its stderr in `log`.
pub fn spawn_logged(log: &std::path::Path) -> Result<(), StartError> {
    let failed = |message: String| StartError::Failed { message };
    if let Some(stale) = crate::stale::find() {
        return Err(StartError::Stale(stale));
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    // By its full path when found, so a nebula this app installed into
    // ~/.local/bin starts even if the shell profile doesn't put it on PATH.
    let nebula = crate::nebula_setup::find()
        .map(|p| format!("'{}'", p.display().to_string().replace('\'', "'\\''")))
        .unwrap_or_else(|| "nebula".into());
    if let Some(dir) = log.parent() {
        std::fs::create_dir_all(dir).map_err(|e| failed(e.to_string()))?;
    }
    let stderr = std::fs::File::create(log).map_err(|e| failed(e.to_string()))?;
    let mut cmd = daemon_command(&shell, &nebula, std::env::vars_os());
    cmd.stderr(stderr);
    let mut child = cmd.spawn().map_err(|e| failed(e.to_string()))?;
    let until = std::time::Instant::now() + START_GRACE;
    let status = loop {
        match child.try_wait().map_err(|e| failed(e.to_string()))? {
            Some(status) => break status,
            None if std::time::Instant::now() >= until => return Ok(()),
            None => std::thread::sleep(std::time::Duration::from_millis(100)),
        }
    };
    let message = start_failure(&std::fs::read_to_string(log).unwrap_or_default())
        .unwrap_or_else(|| format!("nebula daemon quit right away ({status})."));
    // Raced with a daemon going out of reach: say so rather than the lock error.
    if message.contains("already running") {
        if let Some(stale) = crate::stale::find() {
            return Err(StartError::Stale(stale));
        }
    }
    Err(failed(message))
}

#[tauri::command]
pub async fn start_daemon() -> Result<(), StartError> {
    tauri::async_runtime::spawn_blocking(spawn_daemon)
        .await
        .map_err(|e| StartError::Failed {
            message: e.to_string(),
        })?
}

fn read_json(path: PathBuf) -> serde_json::Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::Value::Null)
}

/// nebula's settings: `config.json` with `config.local.json` laid over it key
/// by key, the same merge the TUI and daemon read.
#[tauri::command]
pub fn read_settings() -> serde_json::Value {
    let mut merged = match read_json(paths::config_path()) {
        serde_json::Value::Object(map) => map,
        _ => serde_json::Map::new(),
    };
    if let serde_json::Value::Object(local) = read_json(paths::config_local_path()) {
        merged.extend(local);
    }
    serde_json::Value::Object(merged)
}

/// The AGENT PRESETS list the TUI edits; empty when there is none.
#[tauri::command]
pub fn read_presets() -> serde_json::Value {
    match read_json(paths::data_dir().join("agent_presets.json")) {
        v @ serde_json::Value::Array(_) => v,
        _ => serde_json::Value::Array(vec![]),
    }
}

/// A line from the webview on stdout, for debugging a build you can't see.
#[tauri::command]
pub fn debug_log(msg: String) {
    println!("[webview] {msg}");
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    exists: bool,
    /// Symlinks resolved when the folder exists, so it compares against the
    /// daemon's own paths; the path as given otherwise.
    path: PathBuf,
    /// A `.git` (directory, or a linked worktree's file) in it or above it —
    /// the same stat-per-ancestor test the TUI makes before `git init`.
    in_git_repo: bool,
    /// An empty folder (S88): a clone or a new project can go in it.
    empty: bool,
}

/// What the add-project flow needs to know before asking the daemon: the
/// webview cannot stat the filesystem itself.
#[tauri::command]
pub fn inspect_folder(path: PathBuf) -> FolderInfo {
    let exists = path.exists();
    let path = std::fs::canonicalize(&path).unwrap_or(path);
    let in_git_repo = exists && path.ancestors().any(|d| d.join(".git").exists());
    let empty = std::fs::read_dir(&path).is_ok_and(|mut e| e.next().is_none());
    FolderInfo {
        exists,
        path,
        in_git_repo,
        empty,
    }
}

#[cfg(test)]
mod tests {
    use super::{daemon_command, start_failure};

    #[test]
    fn a_failed_start_shows_nebulas_error_not_the_shells() {
        let stderr = "zsh: can't set tty pgrp: Inappropriate ioctl for device\n\
                      Error: another nebula daemon is already running\n";
        assert_eq!(
            start_failure(stderr).as_deref(),
            Some("another nebula daemon is already running")
        );
        let stderr = "Last login: Sat Oct 18\nzsh:1: command not found: nebula\n\n";
        assert_eq!(
            start_failure(stderr).as_deref(),
            Some("zsh:1: command not found: nebula")
        );
        assert_eq!(start_failure("zsh: no job control in this shell\n"), None);
    }

    /// A stand-in nebula that writes down the environment it's started with.
    #[test]
    fn a_daemon_starts_without_the_apps_own_environment() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("daemon-env-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (nebula, out) = (dir.join("nebula"), dir.join("env"));
        let script = format!("#!/bin/sh\nenv > '{}'\n", out.display());
        std::fs::write(&nebula, script).unwrap();
        std::fs::set_permissions(&nebula, std::fs::Permissions::from_mode(0o755)).unwrap();
        let home = dir.display().to_string();
        let vars = [
            ("HOME", home.as_str()),
            ("PATH", "/usr/bin:/bin"),
            ("NEBULA_RUNTIME_DIR", "/tmp/x"),
            ("OBSERVATORY_CONTROL", "/live/control.sock"),
            ("TAURI_CONFIG", "{}"),
            ("CARGO_TARGET_DIR", "/live/target"),
        ];
        let status = daemon_command(
            "/bin/sh",
            &format!("'{}'", nebula.display()),
            vars.map(|(k, v)| (k.into(), v.into())),
        )
        .stderr(std::process::Stdio::null())
        .status()
        .unwrap();
        let env = std::fs::read_to_string(&out).unwrap_or_default();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(status.success());
        let has = |name: &str| env.lines().any(|l| l.starts_with(&format!("{name}=")));
        assert!(has("NEBULA_RUNTIME_DIR") && has("HOME"));
        for name in ["OBSERVATORY_CONTROL", "TAURI_CONFIG", "CARGO_TARGET_DIR"] {
            assert!(!has(name), "{name} reached the daemon");
        }
    }
}
