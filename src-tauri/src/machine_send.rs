//! A file dropped here on a thread that runs on another machine (sendFiles.ts):
//! sent to that machine's `observatory serve`, by the `POST /upload` a phone's
//! photos go through (serve/uploads.rs), and the path it was saved at there
//! given back, for the thread's agent to read. curl reads it from the disk, so
//! a long video never goes through the webview.

use crate::machine_pair::{base, curl_config_within, quote, run_curl, said, token_for};
use std::path::Path;

/// The most `/upload` takes.
const MAX_BYTES: u64 = 1 << 30;
/// How long one file may take in all, and how long it may stand still.
const MAX_SECS: u32 = 60 * 60;
const QUIET_SECS: u32 = 60;

/// Send the file at `path` to the machine at `url`, for `thread`: its path there.
#[tauri::command]
pub async fn send_file_over(url: String, thread: String, path: String) -> Result<String, String> {
    let url = base(&url)?;
    tauri::async_runtime::spawn_blocking(move || send(&url, &thread, &path, token_for(&url)))
        .await
        .map_err(|e| e.to_string())?
}

fn send(url: &str, thread: &str, path: &str, token: Option<String>) -> Result<String, String> {
    let file = Path::new(path);
    if !file.is_absolute() || path.chars().any(char::is_control) {
        return Err("that isn't a file's path".into());
    }
    let meta = std::fs::metadata(file).map_err(|e| e.to_string())?;
    if meta.is_dir() {
        return Err("it's a folder, and only files are copied".into());
    }
    if !meta.is_file() {
        return Err("it isn't a file".into());
    }
    if meta.len() > MAX_BYTES {
        return Err("it's over 1 GB".into());
    }
    let name = file
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    let to = format!(
        "{url}/upload?name={}&thread={}",
        plain(&name),
        plain(thread)
    );
    let mut got = run_curl(&config(&to, token.as_deref(), path))?;
    // Unpaired since: as the tailnet's own user, as the connection falls back (hubs.ts).
    if got.0 == 401 && token.is_some() {
        got = run_curl(&config(&to, None, path))?;
    }
    let (status, body) = got;
    if status != 200 {
        return Err(match said(&body) {
            s if s.is_empty() => format!("it answered {status}"),
            s => s,
        });
    }
    serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| v["path"].as_str().map(String::from))
        .filter(|p| p.starts_with('/'))
        .ok_or_else(|| "it answered, but not with where the file is".into())
}

fn config(url: &str, token: Option<&str>, path: &str) -> String {
    [
        curl_config_within(url, token, None, MAX_SECS),
        // As the app's own page, which its socket there comes from too (serve/auth.rs).
        format!("header = {}\n", quote("Origin: tauri://localhost")),
        "request = \"POST\"\n".into(),
        // A name with [ or { in it is a name, not a pattern.
        "globoff\n".into(),
        format!("upload-file = {}\n", quote(path)),
        // The file waits until that machine says to send it, so a refusal is
        // read before any of it goes. Sent straight away, it could still be on
        // its way when the refusal came and the connection closed, which reads
        // as no answer. HTTP/1.1, as curl doesn't wait in HTTP/2.
        format!("header = {}\n", quote("Expect: 100-continue")),
        "expect100-timeout = 10\nhttp1.1\n".into(),
        "connect-timeout = 10\n".into(),
        format!("speed-limit = 1\nspeed-time = {QUIET_SECS}\n"),
    ]
    .concat()
}

/// `s` percent-encoded for a query.
fn plain(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' => {
                char::from(b).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::Request;
    use axum::http::StatusCode;
    use axum::response::IntoResponse;

    /// A stand-in for the other machine: it takes the token `good`, or none
    /// from the app's page, and answers with what it was sent.
    async fn there() -> String {
        let app = axum::Router::new().fallback(|req: Request| async move {
            let headers = req.headers().clone();
            let head = |n| headers.get(n).map_or("", |v| v.to_str().unwrap());
            let (auth, origin) = (head("authorization"), head("origin"));
            if !auth.is_empty() && auth != "Bearer good" {
                return (StatusCode::UNAUTHORIZED, "not paired").into_response();
            }
            if origin != "tauri://localhost" || req.method() != axum::http::Method::POST {
                return (StatusCode::FORBIDDEN, "not from the app").into_response();
            }
            let query = req.uri().query().unwrap_or("").to_string();
            let body = axum::body::to_bytes(req.into_body(), 1 << 20)
                .await
                .unwrap();
            serde_json::json!({ "path": format!("/up/{query}/{}", body.len()) })
                .to_string()
                .into_response()
        });
        let on = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", on.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(on, app).await });
        url
    }

    async fn sent(url: &str, path: &Path, token: Option<&str>) -> Result<String, String> {
        let (url, path) = (url.to_string(), path.to_string_lossy().into_owned());
        let token = token.map(String::from);
        tokio::task::spawn_blocking(move || send(&url, "T1", &path, token))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn a_file_goes_whole_under_its_name_and_its_path_there_comes_back() {
        let dir = std::env::temp_dir().join(format!("obs-send-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let shot = dir.join("My \"shot\" [1] {a}.png");
        std::fs::write(&shot, vec![7u8; 300_000]).unwrap();
        let url = there().await;
        let at = "/up/name=My%20%22shot%22%20%5B1%5D%20%7Ba%7D.png&thread=T1/300000";
        assert_eq!(sent(&url, &shot, None).await.unwrap(), at);
        assert_eq!(sent(&url, &shot, Some("good")).await.unwrap(), at);
        // A token it no longer takes: sent again without it.
        assert_eq!(sent(&url, &shot, Some("old")).await.unwrap(), at);
        assert!(sent(&url, &dir, None).await.unwrap_err().contains("folder"));
        assert!(sent(&url, &dir.join("gone.png"), None).await.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A machine that takes only a send without a token, and whose refusal is
    /// lost when the file is already on its way: on a Mac, the connection
    /// closing under what's still being sent throws away an answer curl hasn't
    /// read yet. Gives its address, and each request's token and file bytes.
    fn refuses_early() -> (String, std::sync::mpsc::Receiver<(bool, usize)>) {
        use std::io::{Read, Write};
        let on = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", on.local_addr().unwrap());
        let (say, heard) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for conn in on.incoming() {
                let mut conn = conn.unwrap();
                let (mut got, mut buf) = (Vec::new(), [0u8; 16 * 1024]);
                let head = loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0, "it hung up before asking");
                    got.extend_from_slice(&buf[..n]);
                    if let Some(at) = got.windows(4).position(|w| w == b"\r\n\r\n") {
                        break at + 4;
                    }
                };
                let asked = String::from_utf8_lossy(&got[..head]).to_lowercase();
                let mut body = got.len() - head;
                if asked.contains("authorization:") {
                    // Time for a file that isn't waiting for an answer to come.
                    let wait = std::time::Duration::from_millis(500);
                    conn.set_read_timeout(Some(wait)).unwrap();
                    body += conn.read(&mut buf).unwrap_or(0);
                    say.send((true, body)).unwrap();
                    if body == 0 {
                        let no =
                            "HTTP/1.1 401 Unauthorized\r\ncontent-length: 10\r\n\r\nnot paired";
                        conn.write_all(no.as_bytes()).unwrap();
                    }
                    continue;
                }
                conn.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
                while body < 300_000 {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0, "it hung up before the file was whole");
                    body += n;
                }
                say.send((false, body)).unwrap();
                let yes = "HTTP/1.1 200 OK\r\ncontent-length: 14\r\n\r\n{\"path\":\"/up\"}";
                conn.write_all(yes.as_bytes()).unwrap();
            }
        });
        (url, heard)
    }

    #[tokio::test]
    async fn an_old_token_is_refused_before_the_file_goes_and_it_goes_once_without_it() {
        let file = std::env::temp_dir().join(format!("obs-send-old-{}", std::process::id()));
        std::fs::write(&file, vec![7u8; 300_000]).unwrap();
        let (url, heard) = refuses_early();
        assert_eq!(sent(&url, &file, Some("old")).await.unwrap(), "/up");
        let asked: Vec<_> = heard.try_iter().collect();
        assert_eq!(asked, [(true, 0), (false, 300_000)]);
        std::fs::remove_file(&file).unwrap();
    }

    #[tokio::test]
    async fn a_machine_that_isnt_there_didnt_answer() {
        let file = std::env::temp_dir().join(format!("obs-send-none-{}", std::process::id()));
        std::fs::write(&file, vec![7u8; 300_000]).unwrap();
        let on = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", on.local_addr().unwrap());
        // It takes the call and hangs up: it isn't asked again.
        let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = calls.clone();
        std::thread::spawn(move || {
            for conn in on.incoming() {
                count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                drop(conn);
            }
        });
        let why = sent(&url, &file, Some("old")).await.unwrap_err();
        assert!(why.contains("didn't answer"), "{why}");
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
        // And nothing listens there at all.
        let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", gone.local_addr().unwrap());
        drop(gone);
        let why = sent(&url, &file, None).await.unwrap_err();
        assert!(why.contains("didn't answer"), "{why}");
        std::fs::remove_file(&file).unwrap();
    }
}
