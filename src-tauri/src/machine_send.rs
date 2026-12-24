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
            let head = |n: &str| {
                req.headers()
                    .get(n)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string()
            };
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
}
