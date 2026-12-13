//! Who may use `observatory serve`: only its owner, through `tailscale
//! serve`. The server listens on 127.0.0.1, so the only way in from another
//! machine is the tailnet proxy, which strips any `Tailscale-User-*` headers a
//! client sends and adds its own for the tailnet user making the request. A
//! request without that header, or from another tailnet user, is refused.
//! A WebSocket must also come from a page this server served: otherwise any
//! site open on the phone could open one, and the proxy would vouch for it.
//! The one other page let in is the Observatory app's own (S44: the Mac app
//! lists this machine's threads beside its own), whose origin is Tauri's
//! `tauri://localhost`: no web page can send that, so another site still
//! can't. Tauri's Windows origin, `http://tauri.localhost`, is left out on
//! purpose: a browser reads `*.localhost` as this machine, so a page from
//! anything serving its port 80 could send it.
//! A paired native app (devices.rs) sends no `Origin`; its device token, as
//! `Authorization: Bearer …`, stands in for that check, never for the owner's.
//! A webview can't put a header on a WebSocket, so on `/ws` alone the token
//! may come as a subprotocol instead (S76: the desktop reaching another
//! machine): `Sec-WebSocket-Protocol: observatory, bearer.<token>`, answered
//! with `observatory`.

use super::devices::{Device, Devices};
use axum::http::HeaderMap;
use serde_json::Value;

pub const LOGIN: &str = "tailscale-user-login";

#[derive(Debug, PartialEq)]
pub enum Refusal {
    /// Not through `tailscale serve`, or from a tagged machine with no user.
    NoLogin,
    NotOwner(String),
    /// A WebSocket opened by a page from another origin.
    CrossOrigin,
    /// A device token that isn't (or is no longer) paired.
    BadToken,
}

impl Refusal {
    pub fn message(&self) -> String {
        match self {
            Refusal::NoLogin => {
                "Observatory answers only through tailscale serve, for its owner.".into()
            }
            Refusal::NotOwner(login) => format!("{login} isn't this Observatory's owner."),
            Refusal::CrossOrigin => "This connection didn't come from Observatory's page.".into(),
            Refusal::BadToken => {
                "This device isn't paired with Observatory (any more). Pair it again.".into()
            }
        }
    }
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty())
}

/// The host (and port) of an `Origin` header: `https://pc.example.ts.net:8443`
/// gives `pc.example.ts.net:8443`.
fn origin_host(origin: &str) -> Option<&str> {
    let rest = origin.split_once("://")?.1;
    Some(rest.split('/').next().unwrap_or(rest)).filter(|h| !h.is_empty())
}

/// The Observatory app's webview, which opens this server's socket from
/// another machine (S44). An exact match only, and only the scheme a
/// browser can't load a page from.
const APP_ORIGINS: &[&str] = &["tauri://localhost"];

/// Whether the request came from a page this server served, or from the
/// Observatory app's own webview.
fn same_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = header(headers, "origin") else {
        return false;
    };
    if APP_ORIGINS.contains(&origin) {
        return true;
    }
    let Some(origin) = origin_host(origin) else {
        return false;
    };
    // tailscale serve passes the Host on, and says it again in
    // X-Forwarded-Host.
    ["host", "x-forwarded-host"]
        .iter()
        .filter_map(|h| header(headers, h))
        .any(|h| h.eq_ignore_ascii_case(origin))
}

/// Whether the request may go on. `websocket` adds the same-origin check.
pub fn check(headers: &HeaderMap, owner: &str, websocket: bool) -> Result<(), Refusal> {
    let login = header(headers, LOGIN).ok_or(Refusal::NoLogin)?;
    if !login.eq_ignore_ascii_case(owner) {
        return Err(Refusal::NotOwner(login.to_string()));
    }
    if websocket && !same_origin(headers) {
        return Err(Refusal::CrossOrigin);
    }
    Ok(())
}

/// The token in `Authorization: Bearer …`, if one was sent.
pub fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = header(headers, "authorization")?;
    let (scheme, token) = value.split_once(' ')?;
    Some(token.trim()).filter(|t| scheme.eq_ignore_ascii_case("bearer") && !t.is_empty())
}

/// The subprotocol a socket's answer names, and the prefix of the one that
/// carries a device token.
pub const SUBPROTOCOL: &str = "observatory";
const TOKEN_PROTOCOL: &str = "bearer.";

/// The token in `Sec-WebSocket-Protocol: observatory, bearer.<token>`, if
/// one was sent. Only with `observatory` offered too, so the answer can name
/// a protocol the client asked for.
pub fn socket_bearer(headers: &HeaderMap) -> Option<&str> {
    let offered: Vec<&str> = headers
        .get_all("sec-websocket-protocol")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .map(str::trim)
        .collect();
    if !offered.contains(&SUBPROTOCOL) {
        return None;
    }
    offered
        .iter()
        .find_map(|p| p.strip_prefix(TOKEN_PROTOCOL))
        .filter(|t| !t.is_empty())
}

/// `check`, for a request that may carry a device token: the owner always,
/// then a token that's sent must be paired, and a paired device passes where
/// `needs_page` would want the same origin. `websocket` (`/ws` only) takes
/// the token from the subprotocol too. The device, when there is one.
pub fn admit(
    headers: &HeaderMap,
    owner: &str,
    needs_page: bool,
    websocket: bool,
    devices: &Devices,
    now: u64,
) -> Result<Option<Device>, Refusal> {
    check(headers, owner, false)?;
    let sent = bearer(headers).or_else(|| websocket.then(|| socket_bearer(headers)).flatten());
    let device = match sent {
        Some(token) => Some(devices.verify(token, now).ok_or(Refusal::BadToken)?),
        None => None,
    };
    if needs_page && device.is_none() && !same_origin(headers) {
        return Err(Refusal::CrossOrigin);
    }
    Ok(device)
}

/// The login of the user this machine belongs to, from `tailscale status
/// --json`: `Self.UserID`, looked up in `User`.
pub fn owner_from_status(json: &str) -> Option<String> {
    let status: Value = serde_json::from_str(json).ok()?;
    let id = status.get("Self")?.get("UserID")?.as_u64()?;
    status
        .get("User")?
        .get(id.to_string())?
        .get("LoginName")?
        .as_str()
        .filter(|l| !l.is_empty())
        .map(String::from)
}

/// Ask tailscale who owns this machine.
pub fn owner_from_tailscale() -> Result<String, String> {
    let out = std::process::Command::new("tailscale")
        .args(["status", "--json"])
        .output()
        .map_err(|e| format!("Couldn't run tailscale ({e})"))?;
    if !out.status.success() {
        return Err(format!(
            "tailscale status failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    owner_from_status(&String::from_utf8_lossy(&out.stdout))
        .ok_or_else(|| "tailscale status doesn't say who owns this machine".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.insert(*k, HeaderValue::from_str(v).unwrap());
        }
        h
    }

    #[test]
    fn a_request_without_a_tailnet_login_is_refused() {
        assert_eq!(
            check(&headers(&[]), "me@example.com", false),
            Err(Refusal::NoLogin)
        );
        assert_eq!(
            check(&headers(&[(LOGIN, "  ")]), "me@example.com", false),
            Err(Refusal::NoLogin)
        );
    }

    #[test]
    fn another_tailnet_user_is_refused() {
        assert_eq!(
            check(
                &headers(&[(LOGIN, "friend@example.com")]),
                "me@example.com",
                false
            ),
            Err(Refusal::NotOwner("friend@example.com".into()))
        );
    }

    #[test]
    fn the_owner_gets_in_whatever_the_case_of_their_login() {
        let h = headers(&[(LOGIN, "Me@Example.com")]);
        assert_eq!(check(&h, "me@example.com", false), Ok(()));
    }

    #[test]
    fn a_websocket_from_another_sites_page_is_refused() {
        let base = [
            (LOGIN, "me@example.com"),
            ("host", "pc.tail1234.ts.net:8443"),
        ];
        let with = |origin: Option<&str>| {
            let mut h = headers(&base);
            if let Some(o) = origin {
                h.insert("origin", HeaderValue::from_str(o).unwrap());
            }
            check(&h, "me@example.com", true)
        };
        assert_eq!(with(None), Err(Refusal::CrossOrigin));
        assert_eq!(
            with(Some("https://evil.example")),
            Err(Refusal::CrossOrigin)
        );
        assert_eq!(
            with(Some("https://pc.tail1234.ts.net")),
            Err(Refusal::CrossOrigin)
        );
        assert_eq!(with(Some("https://pc.tail1234.ts.net:8443")), Ok(()));
    }

    #[test]
    fn the_observatory_app_may_open_the_socket_but_only_for_the_owner() {
        let with = |login: &str, origin: &str| {
            check(
                &headers(&[
                    (LOGIN, login),
                    ("host", "pc.tail1234.ts.net:8443"),
                    ("origin", origin),
                ]),
                "me@example.com",
                true,
            )
        };
        assert_eq!(with("me@example.com", "tauri://localhost"), Ok(()));
        assert_eq!(
            with("friend@example.com", "tauri://localhost"),
            Err(Refusal::NotOwner("friend@example.com".into()))
        );
        // Look-alikes are other sites, and so is the origin a browser gives a
        // page served from this machine's own port 80 or 443.
        for origin in [
            "http://tauri.localhost",
            "https://tauri.localhost",
            "tauri://localhost.evil.example",
            "https://tauri.localhost.evil.example",
            "tauri://evil.example",
        ] {
            assert_eq!(
                with("me@example.com", origin),
                Err(Refusal::CrossOrigin),
                "{origin}"
            );
        }
        // Without the tailnet login it's refused before the origin is read.
        let h = headers(&[("origin", "tauri://localhost")]);
        assert_eq!(check(&h, "me@example.com", true), Err(Refusal::NoLogin));
    }

    #[test]
    fn a_websocket_matches_the_forwarded_host_too() {
        let h = headers(&[
            (LOGIN, "me@example.com"),
            ("host", "127.0.0.1:7420"),
            ("x-forwarded-host", "pc.tail1234.ts.net:8443"),
            ("origin", "https://pc.tail1234.ts.net:8443"),
        ]);
        assert_eq!(check(&h, "me@example.com", true), Ok(()));
    }

    #[test]
    fn the_owner_is_read_from_tailscale_status() {
        let status = r#"{
            "Self": { "HostName": "pc", "UserID": 12345 },
            "User": {
                "12345": { "ID": 12345, "LoginName": "me@example.com" },
                "678": { "ID": 678, "LoginName": "friend@example.com" }
            }
        }"#;
        assert_eq!(owner_from_status(status).as_deref(), Some("me@example.com"));
        assert_eq!(
            owner_from_status(r#"{"Self": {"UserID": 9}, "User": {}}"#),
            None
        );
        assert_eq!(owner_from_status("not json"), None);
    }
}
