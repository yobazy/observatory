//! Dictation (S50): a recording made on the phone, turned into text by the
//! Whisper server this machine is told about (`--whisper URL`), an
//! OpenAI-compatible `/v1/audio/transcriptions`. The audio goes through here,
//! never from the page to Whisper, so the page needs no other address and
//! the owner check covers it. It's passed to curl on stdin and never written
//! to disk.

use axum::extract::Request;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::Value;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::OnceLock;

/// The most a recording may be: Whisper's own limit.
const MAX_BYTES: usize = 25 << 20;
/// How long Whisper gets, a model's first load included.
const TIMEOUT_SECS: u32 = 60;
pub const DEFAULT_MODEL: &str = "deepdml/faster-whisper-large-v3-turbo-ct2";
pub const NOT_SET_UP: &str = "Dictation isn't set up on this machine";

#[derive(Clone, Debug, PartialEq)]
pub struct Whisper {
    /// `https://host[:port]`, the server's root.
    pub url: String,
    pub model: String,
}

static WHISPER: OnceLock<Option<Whisper>> = OnceLock::new();

pub fn set(whisper: Option<Whisper>) {
    let _ = WHISPER.set(whisper);
}

/// Whether the page should offer the mic.
pub fn available() -> bool {
    configured().is_some()
}

fn configured() -> Option<&'static Whisper> {
    WHISPER.get().and_then(Option::as_ref)
}

/// `--whisper URL`: only http(s), since it goes to curl as an argument.
pub fn parse(url: Option<String>, model: Option<String>) -> Result<Option<Whisper>, String> {
    let Some(url) = url.map(|u| u.trim().trim_end_matches('/').to_string()) else {
        return Ok(None);
    };
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .unwrap_or("");
    if rest.is_empty() || rest.contains(char::is_whitespace) {
        return Err(format!(
            "--whisper is the Whisper server's https:// address, not {url}"
        ));
    }
    let model = model
        .map(|m| m.trim().to_string())
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| DEFAULT_MODEL.to_string());
    Ok(Some(Whisper { url, model }))
}

/// The file name Whisper is told, from what the browser recorded: iOS
/// records MP4 audio, Chrome WebM, and the server goes by the extension.
fn file_name(content_type: &str) -> &'static str {
    let mime = content_type.split(';').next().unwrap_or("").trim();
    match mime.to_ascii_lowercase().as_str() {
        "audio/mp4" | "video/mp4" => "audio.mp4",
        "audio/x-m4a" | "audio/m4a" | "audio/aac" => "audio.m4a",
        "audio/ogg" => "audio.ogg",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "audio.wav",
        "audio/mpeg" => "audio.mp3",
        _ => "audio.webm",
    }
}

fn answer(status: StatusCode, message: impl Into<String>) -> Response {
    (status, message.into()).into_response()
}

/// `POST /transcribe`, the recording as the body: `{"text": …}`.
pub async fn transcribe(req: Request) -> Response {
    transcribe_with(configured().cloned(), req).await
}

async fn transcribe_with(whisper: Option<Whisper>, req: Request) -> Response {
    let Some(whisper) = whisper else {
        return answer(StatusCode::SERVICE_UNAVAILABLE, NOT_SET_UP);
    };
    let name = file_name(
        req.headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or(""),
    );
    let audio = match axum::body::to_bytes(req.into_body(), MAX_BYTES).await {
        Ok(bytes) if bytes.is_empty() => {
            return answer(StatusCode::BAD_REQUEST, "The recording was empty")
        }
        Ok(bytes) => bytes,
        Err(_) => {
            return answer(
                StatusCode::PAYLOAD_TOO_LARGE,
                "That recording is over 25 MB",
            )
        }
    };
    let asked = tokio::task::spawn_blocking(move || ask(&whisper, name, &audio)).await;
    match asked {
        Ok(Ok(text)) => (
            [(header::CONTENT_TYPE, "application/json")],
            serde_json::json!({ "text": text }).to_string(),
        )
            .into_response(),
        Ok(Err((status, message))) => answer(status, message),
        Err(e) => answer(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

/// Sends the audio to Whisper with curl and gives back the text it heard.
fn ask(whisper: &Whisper, name: &str, audio: &[u8]) -> Result<String, (StatusCode, String)> {
    let failed = |e: std::io::Error| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Couldn't run curl ({e})"),
        )
    };
    let mut child = Command::new("curl")
        .args(["-sS", "--max-time", &TIMEOUT_SECS.to_string()])
        .args(["-w", "\n%{http_code}"])
        .arg("-F")
        .arg(format!("file=@-;filename={name}"))
        .arg("--form-string")
        .arg(format!("model={}", whisper.model))
        .arg("--form-string")
        .arg("response_format=json")
        .arg(format!("{}/v1/audio/transcriptions", whisper.url))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(failed)?;
    if let Some(mut stdin) = child.stdin.take() {
        // curl reads all of stdin before it sends; a write error shows up as
        // curl's own failure below.
        let _ = stdin.write_all(audio);
    }
    let out = child.wait_with_output().map_err(failed)?;
    if !out.status.success() {
        // 28: curl's timeout.
        return Err(if out.status.code() == Some(28) {
            (
                StatusCode::GATEWAY_TIMEOUT,
                format!("Whisper didn't answer in {TIMEOUT_SECS} s"),
            )
        } else {
            (
                StatusCode::BAD_GATEWAY,
                format!(
                    "Couldn't reach Whisper: {}",
                    String::from_utf8_lossy(&out.stderr).trim()
                ),
            )
        });
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let (body, code) = stdout.rsplit_once('\n').unwrap_or(("", &stdout));
    if code.trim() != "200" {
        let said = body.trim().chars().take(300).collect::<String>();
        return Err((
            StatusCode::BAD_GATEWAY,
            format!("Whisper answered {}: {said}", code.trim()),
        ));
    }
    serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("text").and_then(Value::as_str).map(str::to_string))
        .map(|t| t.trim().to_string())
        .ok_or_else(|| {
            (
                StatusCode::BAD_GATEWAY,
                "Whisper's answer had no text".to_string(),
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use std::sync::{Arc, Mutex};

    fn post(content_type: &str, body: Vec<u8>) -> Request {
        Request::builder()
            .method("POST")
            .uri("/transcribe")
            .header(header::CONTENT_TYPE, content_type)
            .body(Body::from(body))
            .unwrap()
    }

    async fn text_of(res: Response) -> (StatusCode, String) {
        let status = res.status();
        let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
            .await
            .unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    #[tokio::test]
    async fn without_a_whisper_server_dictation_is_not_set_up() {
        let (status, text) =
            text_of(transcribe_with(None, post("audio/webm", vec![1])).await).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(text, "Dictation isn't set up on this machine");
    }

    #[test]
    fn the_whisper_address_is_http_and_the_model_has_a_default() {
        assert_eq!(parse(None, None), Ok(None));
        assert_eq!(
            parse(Some("https://pc.example.ts.net:9000/".into()), None),
            Ok(Some(Whisper {
                url: "https://pc.example.ts.net:9000".into(),
                model: "deepdml/faster-whisper-large-v3-turbo-ct2".into(),
            }))
        );
        assert_eq!(
            parse(Some("http://127.0.0.1:9000".into()), Some("tiny".into()))
                .unwrap()
                .unwrap()
                .model,
            "tiny"
        );
        assert!(parse(Some("--upload-file=/etc/passwd".into()), None).is_err());
        assert!(parse(Some("https://".into()), None).is_err());
    }

    #[test]
    fn the_file_name_follows_what_the_browser_recorded() {
        assert_eq!(file_name("audio/mp4"), "audio.mp4");
        assert_eq!(file_name("audio/webm;codecs=opus"), "audio.webm");
        assert_eq!(file_name("audio/ogg; codecs=opus"), "audio.ogg");
        assert_eq!(file_name(""), "audio.webm");
    }

    /// A Whisper stand-in on a free port: keeps what it was sent and answers
    /// with `reply`.
    async fn fake_whisper(status: u16, reply: &'static str) -> (String, Arc<Mutex<String>>) {
        let seen = Arc::new(Mutex::new(String::new()));
        let keep = seen.clone();
        let app = axum::Router::new().fallback(move |req: Request| {
            let keep = keep.clone();
            async move {
                let path = req.uri().path().to_string();
                let body = axum::body::to_bytes(req.into_body(), 1 << 20)
                    .await
                    .unwrap();
                *keep.lock().unwrap() = format!("{path}\n{}", String::from_utf8_lossy(&body));
                (
                    StatusCode::from_u16(status).unwrap(),
                    [(header::CONTENT_TYPE, "application/json")],
                    reply,
                )
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), seen)
    }

    #[tokio::test]
    async fn a_recording_goes_to_whisper_and_its_text_comes_back() {
        let (url, seen) = fake_whisper(200, r#"{"text":" run the tests "}"#).await;
        let whisper = Whisper {
            url,
            model: DEFAULT_MODEL.into(),
        };
        let res = transcribe_with(Some(whisper), post("audio/mp4", b"AUDIOBYTES".to_vec())).await;
        let (status, text) = text_of(res).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(text, r#"{"text":"run the tests"}"#);
        let seen = seen.lock().unwrap().clone();
        assert!(seen.starts_with("/v1/audio/transcriptions\n"), "{seen}");
        assert!(seen.contains(r#"filename="audio.mp4""#), "{seen}");
        assert!(seen.contains("AUDIOBYTES"), "{seen}");
        assert!(
            seen.contains("deepdml/faster-whisper-large-v3-turbo-ct2"),
            "{seen}"
        );
    }

    #[tokio::test]
    async fn whisper_failing_says_so() {
        let (url, _) = fake_whisper(500, r#"{"detail":"model not found"}"#).await;
        let whisper = Whisper {
            url,
            model: "nope".into(),
        };
        let (status, text) =
            text_of(transcribe_with(Some(whisper), post("audio/webm", vec![1, 2])).await).await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert_eq!(
            text,
            r#"Whisper answered 500: {"detail":"model not found"}"#
        );
    }

    #[tokio::test]
    async fn an_empty_recording_is_refused() {
        let whisper = Whisper {
            url: "http://127.0.0.1:9".into(),
            model: DEFAULT_MODEL.into(),
        };
        let (status, _) =
            text_of(transcribe_with(Some(whisper), post("audio/webm", vec![])).await).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
}
