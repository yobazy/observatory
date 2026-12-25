//! This machine's end of `observatory spawn`: a Unix socket in the app's
//! folder, made readable and writable by this user only, taking one JSON
//! line and answering one (`{"ok": …}` or `{"err": "…"}`). Nothing listens
//! on the network for it. A line without the right token is refused before
//! anything else is read from it.
//!
//! The app and a serve on the same machine (the phone's server on the Mac)
//! both offer it; whichever starts first holds the socket, and the other
//! takes over if that one goes.

use super::cli::{Ask, Spawn};
use super::{bin_dir, install_script, same_token, socket_path, token};
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

/// How often a socket someone else holds is checked on.
const RECHECK: Duration = Duration::from_secs(30);
/// The longest line taken: a task is text, not a file.
const MAX_LINE: usize = 64 << 10;
/// A client gets this long to send its line.
const READ_WAIT: Duration = Duration::from_secs(10);

/// What the endpoint does with an ask it let in: the other machines, and
/// the guard's say (forward.rs, or a test's stand-in).
pub trait Reach {
    fn machines(&self) -> Result<Value, String>;
    fn projects(&self, on: &str) -> Result<Value, String>;
    fn spawn(&self, s: &Spawn) -> Result<Value, String>;
    /// Whether the scope guard lets the agent `from` start a thread in
    /// `project` (the guard's own reason when it doesn't).
    fn guard(&self, from: Option<&str>, project: &str) -> Result<(), String>;
}

/// The answer to one line, given the token it must carry.
pub fn answer(line: &str, token: &str, reach: &dyn Reach) -> Value {
    let reply = |r: Result<Value, String>| match r {
        Ok(ok) => json!({ "ok": ok }),
        Err(err) => json!({ "err": err }),
    };
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return reply(Err("That wasn't a request Observatory reads.".into()));
    };
    let sent = v.get("token").and_then(Value::as_str).unwrap_or("");
    if token.is_empty() || !same_token(sent, token) {
        return reply(Err(
            "Refused: that isn't this machine's agent token. observatory spawn runs inside an Observatory thread.".into(),
        ));
    }
    let from = v.get("from").and_then(Value::as_str);
    let Ok(ask) = serde_json::from_value::<Ask>(v.clone()) else {
        return reply(Err("That wasn't a request Observatory reads.".into()));
    };
    reply(match &ask {
        Ask::Machines => reach.machines(),
        Ask::Projects { on } => reach.projects(on),
        // The guard can only judge a spawn that says which thread asks.
        Ask::Spawn(_) if from.is_none_or(|f| f.trim().is_empty()) => Err(
            "Refused: no thread named. observatory spawn runs inside an Observatory thread.".into(),
        ),
        Ask::Spawn(s) => reach.guard(from, &s.project).and_then(|()| reach.spawn(s)),
    })
}

/// Whether something answers on the socket at `path`.
async fn alive(path: &Path) -> bool {
    UnixStream::connect(path).await.is_ok()
}

/// Listen on `path`, taking over a socket file nobody answers on.
pub(crate) async fn bind(path: &Path) -> Result<UnixListener, String> {
    if path.exists() {
        if alive(path).await {
            return Err("in use".into());
        }
        let _ = std::fs::remove_file(path);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let listener = UnixListener::bind(path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
            .map_err(|e| e.to_string())?;
    }
    Ok(listener)
}

async fn client(stream: UnixStream, token: String) {
    let (read, mut write) = stream.into_split();
    let mut reader = BufReader::new(read).take(MAX_LINE as u64);
    let mut line = String::new();
    let got = tokio::time::timeout(READ_WAIT, reader.read_line(&mut line)).await;
    let reply = match got {
        Ok(Ok(n)) if n > 0 => {
            tokio::task::spawn_blocking(move || answer(&line, &token, &super::forward::Paired))
                .await
                .unwrap_or_else(|e| json!({ "err": e.to_string() }))
        }
        _ => json!({ "err": "No request came." }),
    };
    let _ = write.write_all(format!("{reply}\n").as_bytes()).await;
}

/// Offer the socket for as long as the process runs: the app's setup and
/// `observatory serve` start it.
pub async fn run() {
    let path = socket_path();
    if let Ok(exe) = std::env::current_exe() {
        if let Err(e) = install_script(&bin_dir(), &exe) {
            eprintln!("observatory: couldn't put the observatory command in place: {e}");
        }
    }
    loop {
        let token = match token() {
            Ok(t) => t,
            Err(e) => {
                eprintln!("observatory: {e}");
                tokio::time::sleep(RECHECK).await;
                continue;
            }
        };
        let listener = match bind(&path).await {
            Ok(l) => l,
            Err(_) => {
                tokio::time::sleep(RECHECK).await;
                continue;
            }
        };
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(client(stream, token.clone()));
        }
    }
}
