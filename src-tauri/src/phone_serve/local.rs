//! Talking to this machine's own `observatory serve` on 127.0.0.1 (S74):
//! whether one answers on the port, and its pairing routes (S55) for the
//! QR code and the paired devices. The request says what `tailscale serve`
//! would: the owner's login, the page's origin (the server's own, so the
//! admin routes let it in), and the tailnet address the link should carry.
//! Loopback only, plain HTTP/1.1, so no curl or client crate.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

const CONNECT: Duration = Duration::from_millis(800);
const READ: Duration = Duration::from_secs(8);

#[derive(Debug, PartialEq)]
pub enum Answer {
    /// Nothing listens there.
    Closed,
    Http(u16, String),
}

/// The body of a chunked answer, put back together.
fn unchunk(body: &str) -> String {
    let mut out = String::new();
    let mut rest = body;
    while let Some((size, tail)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
        if n == 0 || tail.len() < n {
            break;
        }
        out.push_str(&tail[..n]);
        rest = tail[n..].trim_start_matches("\r\n");
    }
    out
}

/// The status and body of a whole HTTP answer.
pub fn parse_answer(raw: &str) -> Option<(u16, String)> {
    let (head, body) = raw.split_once("\r\n\r\n")?;
    let status = head.split_whitespace().nth(1)?.parse().ok()?;
    let chunked = head
        .lines()
        .any(|l| l.to_ascii_lowercase().replace(' ', "") == "transfer-encoding:chunked");
    Some((
        status,
        if chunked {
            unchunk(body)
        } else {
            body.to_string()
        },
    ))
}

/// What a request to the server says: as from `owner` through tailscale
/// serve at `public` (`host:port`), from the server's own page.
pub fn headers(port: u16, owner: &str, public: Option<&str>) -> Vec<(&'static str, String)> {
    let host = format!("127.0.0.1:{port}");
    let mut h = vec![
        ("Host", host.clone()),
        ("Origin", format!("http://{host}")),
        ("Tailscale-User-Login", owner.to_string()),
    ];
    if let Some(p) = public {
        h.push(("X-Forwarded-Host", p.to_string()));
    }
    h
}

/// One request to 127.0.0.1:`port`, with `headers`.
pub fn request(
    port: u16,
    method: &str,
    path: &str,
    owner: &str,
    public: Option<&str>,
) -> Result<Answer, String> {
    // Header values from tailscale's output: never a line break into the request.
    let plain = |v: &str| !v.chars().any(|c| c.is_control());
    if !plain(owner) || !plain(path) || !public.is_none_or(plain) {
        return Err("That doesn't look like an address or a login.".into());
    }
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = match TcpStream::connect_timeout(&addr, CONNECT) {
        Ok(s) => s,
        Err(_) => return Ok(Answer::Closed),
    };
    let _ = stream.set_read_timeout(Some(READ));
    let _ = stream.set_write_timeout(Some(READ));
    let mut req = format!("{method} {path} HTTP/1.1\r\n");
    for (k, v) in headers(port, owner, public) {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str("Accept: application/json\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Couldn't ask the server: {e}"))?;
    let mut raw = Vec::new();
    let _ = stream.read_to_end(&mut raw);
    let text = String::from_utf8_lossy(&raw);
    parse_answer(&text)
        .map(|(s, b)| Answer::Http(s, b))
        .ok_or_else(|| "The server's answer made no sense.".into())
}

/// What's on the port.
#[derive(Debug, PartialEq, Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Probe {
    Free,
    /// An Observatory server that lets this machine's owner in.
    Observatory {
        name: String,
        version: String,
    },
    /// An Observatory server for another tailnet login.
    OtherOwner {
        said: String,
    },
    /// Something that isn't Observatory.
    Taken,
}

pub fn read_probe(answer: &Answer) -> Probe {
    match answer {
        Answer::Closed => Probe::Free,
        Answer::Http(200, body) => match serde_json::from_str::<serde_json::Value>(body) {
            Ok(v) if v["app"] == "observatory" => Probe::Observatory {
                name: v["name"].as_str().unwrap_or("").into(),
                version: v["version"].as_str().unwrap_or("").into(),
            },
            _ => Probe::Taken,
        },
        // serve/auth.rs's refusals all name Observatory.
        Answer::Http(403, body) if body.contains("Observatory") => Probe::OtherOwner {
            said: body.trim().chars().take(200).collect(),
        },
        Answer::Http(..) => Probe::Taken,
    }
}

pub fn probe(port: u16, owner: &str) -> Probe {
    match request(port, "GET", "/hello", owner, None) {
        Ok(a) => read_probe(&a),
        Err(_) => Probe::Taken,
    }
}

/// The server's own words for a refusal (a JSON string, or text).
pub fn said(body: &str) -> String {
    match serde_json::from_str::<serde_json::Value>(body) {
        Ok(serde_json::Value::String(s)) => s,
        _ => body.trim().chars().take(200).collect(),
    }
}

/// A JSON answer from one of the pairing routes, or what went wrong.
pub fn json(
    port: u16,
    method: &str,
    path: &str,
    owner: &str,
    public: Option<&str>,
) -> Result<serde_json::Value, String> {
    match request(port, method, path, owner, public)? {
        Answer::Closed => Err("The phone's server isn't running. Turn it on above.".into()),
        Answer::Http(200, body) => {
            serde_json::from_str(&body).map_err(|_| "The server's answer made no sense.".into())
        }
        Answer::Http(_, body) => Err(said(&body)),
    }
}
