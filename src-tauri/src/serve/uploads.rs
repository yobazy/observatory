//! Files sent up from a page or the iPhone app (a photo or video picked or
//! dropped on a phone) for a reply to carry: saved under this machine's temp
//! folder, in the thread's own folder when the request names it, where a
//! thread's agent may read them (scope_guard's TEMP_DIRS), and the path
//! given back. One that names an id (`&id=`) is told to the messages held
//! here for it (held.rs). A file has its name only once it's whole: until
//! then it's a `.part`, which goes when the upload is cut off.
//! Also the web build's `/preview/…`, the files the Mac app's `preview://`
//! serves.

use axum::body::{Body, HttpBody};
use axum::extract::Request;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use std::path::{Path, PathBuf};
use tokio::io::AsyncWriteExt;

/// The most one upload may be: a few minutes of phone video.
const MAX_BYTES: u64 = 1 << 30;

/// `POST /upload?name=<file name>[&thread=<agent id>][&id=<file id>]`, the
/// file as the body: where it was saved, as `{"path": …}`.
pub async fn upload(req: Request) -> Response {
    let query = req.uri().query().unwrap_or("").to_string();
    let name = param(&query, "name").unwrap_or_default();
    let thread = param(&query, "thread");
    let dir = folder(thread.as_deref());
    let began = std::time::Instant::now();
    let saved = save(&dir, &name, req.into_body(), QUIET).await;
    let landed = saved.and_then(|(path, size)| {
        say_speed(&name, size, began.elapsed());
        super::held::global()
            .landed(param(&query, "id").as_deref(), path, super::held::now())
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
    });
    match landed {
        Ok(path) => (
            [(header::CONTENT_TYPE, "application/json")],
            serde_json::json!({ "path": path }).to_string(),
        )
            .into_response(),
        Err((status, message)) => (status, message).into_response(),
    }
}

/// Where files for `thread` are saved, or for no thread yet.
pub(crate) fn folder(thread: Option<&str>) -> PathBuf {
    // /tmp over macOS's own temp folder, whose long path would fill the
    // reply box the path goes into.
    let tmp = Path::new("/tmp");
    let dir = if tmp.is_dir() {
        tmp.to_path_buf()
    } else {
        std::env::temp_dir()
    }
    .join("observatory-uploads");
    match thread.and_then(thread_folder) {
        Some(folder) => dir.join(folder),
        None => dir,
    }
}

/// `name` made safe, after a stamp of now that keeps two of a name apart.
pub(crate) fn stamped(name: &str) -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    format!("{}-{}", base36(now), safe_name(name))
}

/// How fast a file of any size came, for telling a slow link from a slow
/// app. Its kind only: a file's name can say what's in it.
fn say_speed(name: &str, size: u64, took: std::time::Duration) {
    if size < 1_000_000 {
        return;
    }
    let ext = name.rsplit_once('.').map_or("file", |(_, e)| e);
    let ext: String = ext.chars().filter(char::is_ascii_alphanumeric).collect();
    let secs = took.as_secs_f64().max(0.001);
    let mb = size as f64 / 1e6;
    println!(
        "upload: {ext} {mb:.1} MB in {secs:.1} s, {:.1} Mbit/s",
        mb * 8.0 / secs
    );
}

const PART: &str = "part";
/// A `.part` untouched for this long is from a server that was stopped.
const PART_OLD: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// An upload that sends nothing for this long is over: a phone that lost its
/// network doesn't say so, and would leave its `.part` open for good.
const QUIET: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// A file on its way up, removed unless it's `kept`: also when the phone
/// goes and the request is dropped halfway.
struct Part {
    path: PathBuf,
    kept: bool,
}

impl Drop for Part {
    fn drop(&mut self) {
        if !self.kept {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// Remove the half-sent files a stopped server left, once as it starts.
pub async fn clear_parts() {
    let root = Path::new("/tmp/observatory-uploads").to_path_buf();
    let _ = tokio::task::spawn_blocking(move || clear_parts_in(&root, PART_OLD)).await;
}

fn clear_parts_in(dir: &Path, old: std::time::Duration) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let (path, Ok(meta)) = (e.path(), e.metadata()) else {
            continue;
        };
        if meta.is_dir() {
            clear_parts_in(&path, old);
        } else if path.extension().is_some_and(|x| x == PART)
            && meta
                .modified()
                .ok()
                .and_then(|m| m.elapsed().ok())
                .is_some_and(|age| age >= old)
        {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// A query's `key=` value, percent-decoded.
fn param(query: &str, key: &str) -> Option<String> {
    query
        .split('&')
        .find_map(|kv| kv.strip_prefix(key)?.strip_prefix('='))
        .map(|n| String::from_utf8_lossy(&crate::preview::percent_decode(n)).into_owned())
}

/// Save `body` as `name` in `dir`: its path and size. It's cut off once
/// nothing has come for `quiet`.
async fn save(
    dir: &Path,
    name: &str,
    mut body: Body,
    quiet: std::time::Duration,
) -> Result<(String, u64), (StatusCode, String)> {
    let failed = |e: std::io::Error| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string());
    make_dir(dir).map_err(failed)?;
    let name = stamped(name);
    let path = dir.join(&name);
    let mut part = Part {
        path: dir.join(format!("{name}.{PART}")),
        kept: false,
    };
    let mut file = tokio::fs::File::create(&part.path).await.map_err(failed)?;
    let mut size = 0u64;
    loop {
        let next = std::future::poll_fn(|cx| std::pin::Pin::new(&mut body).poll_frame(cx));
        // 504, which the phone takes as cut off and sends again.
        let Some(frame) = tokio::time::timeout(quiet, next)
            .await
            .map_err(|_| (StatusCode::GATEWAY_TIMEOUT, "it stopped coming".to_string()))?
        else {
            break;
        };
        let frame = frame.map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
        let Ok(data) = frame.into_data() else {
            continue;
        };
        size += data.len() as u64;
        if size > MAX_BYTES {
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "it's over 1 GB".to_string()));
        }
        file.write_all(&data).await.map_err(failed)?;
    }
    file.flush().await.map_err(failed)?;
    tokio::fs::rename(&part.path, &path).await.map_err(failed)?;
    part.kept = true;
    Ok((path.to_string_lossy().into_owned(), size))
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
pub(crate) fn make_dir(dir: &Path) -> std::io::Result<()> {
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
    use futures_util::StreamExt;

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
        let (path, size) = save(&dir, "clip.mov", Body::from(vec![7u8; 3000]), QUIET)
            .await
            .unwrap();
        assert_eq!(size, 3000);
        assert!(path.ends_with("-clip.mov"));
        assert!(PathBuf::from(&path).starts_with(&dir));
        assert_eq!(std::fs::read(&path).unwrap(), vec![7u8; 3000]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn an_upload_cut_off_leaves_nothing() {
        let dir = std::env::temp_dir().join(format!("obs-cut-{}", std::process::id()));
        // The connection breaks after the first bytes.
        let broken = futures_util::stream::iter([
            Ok(vec![7u8; 3000]),
            Err(std::io::Error::other("connection reset")),
        ]);
        let err = save(&dir, "clip.mov", Body::from_stream(broken), QUIET).await;
        assert_eq!(err.unwrap_err().0, StatusCode::BAD_REQUEST);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);

        // The phone goes: the request is dropped while it waits for more.
        let quiet = futures_util::stream::iter([Ok::<_, std::io::Error>(vec![7u8; 3000])])
            .chain(futures_util::stream::pending());
        let up = save(&dir, "clip.mov", Body::from_stream(quiet), QUIET);
        let gone = tokio::time::timeout(std::time::Duration::from_millis(100), up).await;
        assert!(gone.is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);

        // The phone lost its network and the connection never said so.
        let silent = futures_util::stream::iter([Ok::<_, std::io::Error>(vec![7u8; 3000])])
            .chain(futures_util::stream::pending());
        let soon = std::time::Duration::from_millis(50);
        let err = save(&dir, "clip.mov", Body::from_stream(silent), soon).await;
        assert_eq!(err.unwrap_err().0, StatusCode::GATEWAY_TIMEOUT);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_old_half_sent_files_are_cleared() {
        let dir = std::env::temp_dir().join(format!("obs-parts-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("agent-1")).unwrap();
        for f in ["agent-1/a.mov.part", "b.jpg.part", "agent-1/whole.mov"] {
            std::fs::write(dir.join(f), "x").unwrap();
        }
        clear_parts_in(&dir, PART_OLD);
        assert!(dir.join("b.jpg.part").exists());
        clear_parts_in(&dir, std::time::Duration::ZERO);
        assert!(!dir.join("b.jpg.part").exists());
        assert!(!dir.join("agent-1/a.mov.part").exists());
        assert!(dir.join("agent-1/whole.mov").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
