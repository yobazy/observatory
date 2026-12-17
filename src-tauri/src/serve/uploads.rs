//! Files sent up from a page or the iPhone app (a photo or video picked or
//! dropped on a phone) for a reply to carry: saved under this machine's temp
//! folder, in the thread's own folder when the request names it, where a
//! thread's agent may read them (scope_guard's TEMP_DIRS), and the path
//! given back.
//! Also the web build's `/preview/…`, the files the Mac app's `preview://`
//! serves.

use axum::body::{Body, HttpBody};
use axum::extract::Request;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use std::path::Path;
use tokio::io::AsyncWriteExt;

/// The most one upload may be: a few minutes of phone video.
const MAX_BYTES: u64 = 1 << 30;

/// `POST /upload?name=<file name>[&thread=<agent id>]`, the file as the
/// body: where it was saved, as `{"path": …}`.
pub async fn upload(req: Request) -> Response {
    let query = req.uri().query().unwrap_or("").to_string();
    let name = param(&query, "name").unwrap_or_default();
    let thread = param(&query, "thread");
    // /tmp over macOS's own temp folder, whose long path would fill the
    // reply box the path goes into.
    let tmp = Path::new("/tmp");
    let dir = if tmp.is_dir() {
        tmp.to_path_buf()
    } else {
        std::env::temp_dir()
    }
    .join("observatory-uploads");
    let dir = match thread.as_deref().map(thread_folder) {
        Some(Some(folder)) => dir.join(folder),
        _ => dir,
    };
    match save(&dir, &name, req.into_body()).await {
        Ok(path) => (
            [(header::CONTENT_TYPE, "application/json")],
            serde_json::json!({ "path": path }).to_string(),
        )
            .into_response(),
        Err((status, message)) => (status, message).into_response(),
    }
}

/// A query's `key=` value, percent-decoded.
fn param(query: &str, key: &str) -> Option<String> {
    query
        .split('&')
        .find_map(|kv| kv.strip_prefix(key)?.strip_prefix('='))
        .map(|n| String::from_utf8_lossy(&crate::preview::percent_decode(n)).into_owned())
}

async fn save(dir: &Path, name: &str, mut body: Body) -> Result<String, (StatusCode, String)> {
    let failed = |e: std::io::Error| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string());
    make_dir(dir).map_err(failed)?;
    let stamp = base36(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis()),
    );
    let path = dir.join(format!("{stamp}-{}", safe_name(name)));
    let mut file = tokio::fs::File::create(&path).await.map_err(failed)?;
    let mut size = 0u64;
    while let Some(frame) =
        std::future::poll_fn(|cx| std::pin::Pin::new(&mut body).poll_frame(cx)).await
    {
        let frame = frame.map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
        let Ok(data) = frame.into_data() else {
            continue;
        };
        size += data.len() as u64;
        if size > MAX_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&path).await;
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "it's over 1 GB".to_string()));
        }
        file.write_all(&data).await.map_err(failed)?;
    }
    file.flush().await.map_err(failed)?;
    Ok(path.to_string_lossy().into_owned())
}

/// A thread's own uploads folder, from its agent id: the id's letters,
/// digits, `_` and `-` only, so it can't name another folder.
fn thread_folder(id: &str) -> Option<String> {
    let clean: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "_-".contains(*c))
        .take(64)
        .collect();
    (!clean.is_empty()).then_some(clean)
}

/// `n` in base 36: a millisecond stamp in 8 characters.
fn base36(mut n: u128) -> String {
    let mut out = Vec::new();
    loop {
        out.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// The uploads folder, readable by this user only.
fn make_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)
}

/// `name` as a file name that needs no quoting and can't climb out of the
/// folder: letters, digits, `.`, `_` and `-`, the rest as `-`.
fn safe_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || "._-".contains(c) {
                c
            } else {
                '-'
            }
        })
        .collect();
    let clean = clean.trim_start_matches('.');
    let tail: String = clean
        .chars()
        .rev()
        .take(80)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    if tail.is_empty() {
        "upload".into()
    } else {
        tail
    }
}

/// `GET /preview/<absolute path>`: a file opened for preview, as
/// `preview://` serves it in the Mac app (preview.rs).
pub async fn preview(req: Request, scope: &'static crate::preview::PreviewScope) -> Response {
    let path = req.uri().path().trim_start_matches("/preview").to_string();
    let query = req.uri().query().map(str::to_string);
    let range = req
        .headers()
        .get(header::RANGE)
        .map(|r| r.to_str().unwrap_or("").to_string());
    let answer = tokio::task::spawn_blocking(move || {
        crate::preview::respond(scope, &path, query.as_deref(), range.as_deref())
    })
    .await;
    match answer {
        Ok(res) => res.map(|bytes| Body::from(bytes.into_owned())),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn a_name_stays_in_the_folder_and_needs_no_quoting() {
        assert_eq!(safe_name("IMG_1234.JPG"), "IMG_1234.JPG");
        assert_eq!(safe_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_name("my photo (1).jpg"), "my-photo--1-.jpg");
        assert_eq!(safe_name("..hidden.mov"), "hidden.mov");
        assert_eq!(safe_name(""), "upload");
        assert_eq!(safe_name("a\\b\\c.png"), "c.png");
        assert_eq!(safe_name(&format!("{}.mp4", "x".repeat(200))).len(), 80);
    }

    #[test]
    fn query_values_are_read_by_their_whole_key() {
        let q = "name=IMG%201.jpg&thread=agent-3";
        assert_eq!(param(q, "name").as_deref(), Some("IMG 1.jpg"));
        assert_eq!(param(q, "thread").as_deref(), Some("agent-3"));
        assert_eq!(param("filename=x", "name"), None);
    }

    #[test]
    fn a_thread_folder_is_one_plain_name() {
        assert_eq!(thread_folder("agent-12").as_deref(), Some("agent-12"));
        assert_eq!(thread_folder("../../etc").as_deref(), Some("etc"));
        assert_eq!(thread_folder("a/b").as_deref(), Some("ab"));
        assert_eq!(thread_folder("..."), None);
        assert_eq!(thread_folder(""), None);
    }

    #[test]
    fn stamps_are_short() {
        assert_eq!(base36(0), "0");
        assert_eq!(base36(35), "z");
        assert_eq!(base36(1_796_504_285_309).len(), 8);
    }

    #[tokio::test]
    async fn an_upload_is_saved_whole_under_its_name() {
        let dir = std::env::temp_dir().join(format!("obs-uploads-{}", std::process::id()));
        let path = save(&dir, "clip.mov", Body::from(vec![7u8; 3000]))
            .await
            .unwrap();
        assert!(path.ends_with("-clip.mov"));
        assert!(PathBuf::from(&path).starts_with(&dir));
        assert_eq!(std::fs::read(&path).unwrap(), vec![7u8; 3000]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
