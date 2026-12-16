//! One call to n8n's public API (`<base>/api/v1`), by curl as machine_pair.rs
//! makes its calls: the config goes on curl's stdin (`curl -q -K -`) and the
//! key is written into it as the `X-N8N-API-KEY` header, so the key is in no
//! process's arguments. `Conn`, the one thing holding the key, leaves it out
//! of its Debug.

use crate::machine_pair::quote;
use std::fmt;
use std::io::Write;
use std::process::{Command, Stdio};

pub const API: &str = "/api/v1";
const TIMEOUT_SECS: u32 = 15;
/// curl's arguments, the same for every call: its config is on stdin.
pub const ARGV: [&str; 3] = ["-q", "-K", "-"];

/// The address n8n is at, as typed or pasted: `https://host[:port][/path]`,
/// with no trailing `/` and no `/api/v1` (an API URL pasted whole). With no
/// scheme it's https; any scheme but http or https is refused.
pub fn base_url(input: &str) -> Result<String, String> {
    let t = input.trim();
    if t.is_empty() {
        return Err("Give n8n's address, as https://pc.example.ts.net.".into());
    }
    let mut s = if t.contains("://") {
        t.to_string()
    } else {
        format!("https://{t}")
    };
    let lower = s.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("n8n's address starts with http:// or https://.".into());
    }
    loop {
        let before = s.len();
        while s.ends_with('/') {
            s.pop();
        }
        if s.to_ascii_lowercase().ends_with(API) {
            s.truncate(s.len() - API.len());
        }
        if s.len() == before {
            break;
        }
    }
    let rest = s.split_once("://").map(|(_, r)| r).unwrap_or("");
    let host = rest.split('/').next().unwrap_or("");
    let odd = |c: char| c.is_whitespace() || c.is_control() || "?#@\"\\<>{}|^`".contains(c);
    if host.is_empty() || host.starts_with(':') || s.chars().any(odd) {
        return Err(format!("{t} isn't an address n8n can be at."));
    }
    Ok(s)
}

/// The host (and port) of a base URL, for saying where n8n is.
pub fn host_of(base: &str) -> &str {
    let rest = base.split_once("://").map(|(_, r)| r).unwrap_or(base);
    rest.split('/').next().unwrap_or(rest)
}

/// A key as n8n makes them (a JWT, or `n8n_api_` and hex), so it can't break
/// out of the curl config or the Keychain command it's written into.
pub fn plain_key(k: &str) -> bool {
    !k.is_empty()
        && k.len() <= 4096
        && k.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// An instance's address and key, as a call needs them.
#[derive(Clone)]
pub struct Conn {
    pub base: String,
    key: String,
}

impl fmt::Debug for Conn {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Conn")
            .field("base", &self.base)
            .field("key", &"<redacted>")
            .finish()
    }
}

impl Conn {
    pub fn new(base: String, key: String) -> Conn {
        Conn { base, key }
    }

    /// The call for `GET <base>/api/v1<path>`.
    pub fn call(&self, path: &str) -> Call {
        Call::new(&Req {
            method: "GET",
            url: &format!("{}{API}{path}", self.base),
            key: Some(&self.key),
            body: None,
            idempotency: None,
        })
    }

    /// The call for `POST <base>/api/v1<path>`, with a JSON body if any (S147), and
    /// an `Idempotency-Key` when one is given, so a click sent twice starts
    /// one run.
    pub fn post_call(&self, path: &str, body: Option<&str>, idempotency: Option<&str>) -> Call {
        Call::new(&Req {
            method: "POST",
            url: &format!("{}{API}{path}", self.base),
            key: Some(&self.key),
            body,
            idempotency,
        })
    }

    /// The call for a workflow's Webhook trigger, `<method> <base><path>`
    /// (S147). It's n8n's production URL, open to whoever has it, so the
    /// key isn't sent with it.
    pub fn webhook_call(&self, method: &str, path: &str) -> Call {
        let body = matches!(method, "POST" | "PUT" | "PATCH").then_some("{}");
        Call::new(&Req {
            method,
            url: &format!("{}{path}", self.base),
            key: None,
            body,
            idempotency: None,
        })
    }
}

/// One request, as curl's config says it.
struct Req<'a> {
    method: &'a str,
    url: &'a str,
    key: Option<&'a str>,
    body: Option<&'a str>,
    idempotency: Option<&'a str>,
}

/// curl's config for one call, read from its stdin.
fn config(r: &Req) -> String {
    let proto = if r.url.starts_with("https://") {
        "=https"
    } else {
        "=http"
    };
    let mut lines = vec![
        format!("url = {}", quote(r.url)),
        "silent".into(),
        format!("max-time = {TIMEOUT_SECS}"),
        "max-redirs = 0".into(),
        format!("proto = {}", quote(proto)),
        format!(
            "user-agent = {}",
            quote(&format!("observatory/{}", env!("CARGO_PKG_VERSION")))
        ),
        format!("header = {}", quote("Accept: application/json")),
    ];
    if r.method != "GET" {
        lines.push(format!("request = {}", quote(r.method)));
    }
    if let Some(body) = r.body {
        lines.push(format!(
            "header = {}",
            quote("Content-Type: application/json")
        ));
        lines.push(format!("data-binary = {}", quote(body)));
    }
    if let Some(k) = r.idempotency {
        lines.push(format!(
            "header = {}",
            quote(&format!("Idempotency-Key: {k}"))
        ));
    }
    if let Some(key) = r.key {
        lines.push(format!(
            "header = {}",
            quote(&format!("X-N8N-API-KEY: {key}"))
        ));
    }
    // After the body: Retry-After (empty when none), then the status.
    lines.push(format!(
        "write-out = {}",
        quote("\n%header{retry-after}\n%{http_code}")
    ));
    lines.join("\n") + "\n"
}

/// What n8n answered.
#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    pub status: u16,
    pub body: String,
    /// `Retry-After` in seconds, when it gave one as a number.
    pub retry_after: Option<u64>,
}

/// One call: curl's arguments and the config it reads on stdin. No Debug:
/// the config holds the key.
pub struct Call {
    pub argv: Vec<String>,
    pub stdin: String,
}

impl Call {
    fn new(r: &Req) -> Call {
        Call {
            argv: ARGV.iter().map(|a| a.to_string()).collect(),
            stdin: config(r),
        }
    }

    /// Run it. An error when nothing answered (refused, timed out, no route).
    pub fn send(&self) -> Result<Reply, String> {
        // -q first: no ~/.curlrc, which could send the key elsewhere.
        let mut child = Command::new("curl")
            .args(&self.argv)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Couldn't run curl: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(self.stdin.as_bytes());
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        reply_of(&String::from_utf8_lossy(&out.stdout))
    }
}

/// curl's output as a reply: the body, then the write-out's two lines.
pub fn reply_of(out: &str) -> Result<Reply, String> {
    let mut parts = out.rsplitn(3, '\n');
    let code = parts.next().unwrap_or("").trim();
    let retry = parts.next().unwrap_or("").trim();
    let body = parts.next().unwrap_or("");
    match code.parse::<u16>() {
        Ok(status) if status != 0 => Ok(Reply {
            status,
            body: body.to_string(),
            retry_after: retry.parse().ok(),
        }),
        _ => Err("n8n didn't answer".into()),
    }
}

/// Anything that answers GETs of the API: n8n by curl, or the tests' fixtures.
pub trait Fetch {
    fn get(&self, path: &str) -> Result<Reply, String>;
}

impl Fetch for Conn {
    fn get(&self, path: &str) -> Result<Reply, String> {
        self.call(path).send()
    }
}

/// Anything that takes the calls that act on n8n (S147): a POST to the API,
/// and a call to a workflow's webhook.
pub trait Post {
    fn post(
        &self,
        path: &str,
        body: Option<&str>,
        idempotency: Option<&str>,
    ) -> Result<Reply, String>;
    fn webhook(&self, method: &str, path: &str) -> Result<Reply, String>;
}

impl Post for Conn {
    fn post(
        &self,
        path: &str,
        body: Option<&str>,
        idempotency: Option<&str>,
    ) -> Result<Reply, String> {
        self.post_call(path, body, idempotency).send()
    }
    fn webhook(&self, method: &str, path: &str) -> Result<Reply, String> {
        self.webhook_call(method, path).send()
    }
}

/// A query value, percent-encoded (cursors are base64, with `=` and `+`).
pub fn enc(v: &str) -> String {
    v.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}
