//! The Mac app's machine switch (S47, machines.tsx): whether another machine's
//! `observatory serve` answers, and its page in a window of its own. The
//! window is a plain web page with no access to the app's commands (no
//! capability names it), and the server's owner check still applies to it,
//! as it does to a browser on the tailnet.

use crate::serve::machines::{parse_peer, Peer};
use serde::Serialize;
use serde_json::Value;
use std::process::{Command, Stdio};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// Long enough for a slow tailnet hop; a sleeping machine never answers.
const PROBE_SECS: &str = "5";

fn checked(name: &str, url: &str) -> Result<Peer, String> {
    parse_peer(&format!("{name}={url}"))
}

/// What one look at a machine's `/alive` found. The page adds checking
/// and reconnecting while a look is under way (machineHealth.ts); only
/// asleep and server off are trouble.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum MachineCheck {
    /// Its Observatory answered. An older server says only "ok", so the
    /// name and version may be missing.
    Connected {
        #[serde(skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        version: Option<String>,
    },
    /// Nothing answered: asleep, off the tailnet, or a name that doesn't
    /// resolve.
    Asleep { detail: String },
    /// Something answered, but not its Observatory: tailscale serve with
    /// nothing behind it, a refused connection, the owner check saying no,
    /// or another site.
    ServerOff { detail: String },
}

/// Read curl's run: its exit code, the HTTP status (0 when nothing
/// answered), the body and its error text.
fn classify(exit: i32, status: u16, body: &str, err: &str) -> MachineCheck {
    if status == 0 {
        // "curl: (7) Failed to connect…" without its code.
        let err = err.trim().trim_start_matches("curl: ");
        let err = match err.split_once(") ") {
            Some((code, rest)) if code.starts_with('(') => rest,
            _ => err,
        };
        return if err.contains("refused") {
            MachineCheck::ServerOff {
                detail: "it's awake, but nothing takes connections at that address".into(),
            }
        } else if matches!(exit, 35 | 51 | 58 | 60) {
            MachineCheck::ServerOff {
                detail: "it answered, but its HTTPS certificate didn't check out".into(),
            }
        } else if exit == 6 {
            MachineCheck::Asleep {
                detail: "its address didn't resolve".into(),
            }
        } else if exit == 28 {
            MachineCheck::Asleep {
                detail: format!("no answer in {PROBE_SECS} seconds"),
            }
        } else {
            MachineCheck::Asleep {
                detail: if err.is_empty() {
                    format!("curl stopped with code {exit}")
                } else {
                    err.to_string()
                },
            }
        };
    }
    match status {
        200 => {
            if body.trim() == "ok" {
                return MachineCheck::Connected {
                    name: None,
                    version: None,
                };
            }
            let json: Value = serde_json::from_str(body).unwrap_or(Value::Null);
            if json.get("app").and_then(Value::as_str) != Some("observatory") {
                return MachineCheck::ServerOff {
                    detail: "something answered, but not Observatory".into(),
                };
            }
            let text = |k: &str| json.get(k).and_then(Value::as_str).map(String::from);
            MachineCheck::Connected {
                name: text("name"),
                version: text("version"),
            }
        }
        403 => MachineCheck::ServerOff {
            detail: "its owner check turned this app away (403)".into(),
        },
        502..=504 => MachineCheck::ServerOff {
            detail: format!(
                "tailscale serve answered ({status}), but nothing is running behind it"
            ),
        },
        _ => MachineCheck::ServerOff {
            detail: format!("it answered with HTTP {status}"),
        },
    }
}

/// Look once at `url`'s `/alive`.
#[tauri::command]
pub async fn machine_check(url: String) -> Result<MachineCheck, String> {
    let peer = checked("peer", &url)?;
    tauri::async_runtime::spawn_blocking(move || probe(&peer.url))
        .await
        .map_err(|e| e.to_string())?
}

/// curl to `{url}/alive`, read by `classify`; blocks for up to PROBE_SECS.
fn probe(url: &str) -> Result<MachineCheck, String> {
    let out = Command::new("/usr/bin/curl")
        .args(["-q", "--silent", "--show-error", "--output", "-"])
        .args(["--write-out", "\n%{http_code}"])
        .args(["--max-time", PROBE_SECS, "--max-redirs", "0"])
        .args(["--max-filesize", "65536"])
        .args(["--proto", "=http,https"])
        .arg("--")
        .arg(format!("{url}/alive"))
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Couldn't run curl: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let (body, status) = stdout.rsplit_once('\n').unwrap_or(("", &stdout));
    let exit = out.status.code().unwrap_or(-1);
    let mut err = String::from_utf8_lossy(&out.stderr).into_owned();
    // curl's 7 is both "refused" (awake, nothing listening) and "no route"
    // (asleep), and some builds word both "Couldn't connect to server".
    if exit == 7 && refused(url) {
        err = "Connection refused".into();
    }
    Ok(classify(
        exit,
        status.trim().parse().unwrap_or(0),
        body,
        &err,
    ))
}

/// Whether the machine behind `url` turns a connection away at once.
fn refused(url: &str) -> bool {
    use std::net::{TcpStream, ToSocketAddrs};
    let Ok(parsed) = Url::parse(url) else {
        return false;
    };
    let (Some(host), Some(port)) = (parsed.host_str(), parsed.port_or_known_default()) else {
        return false;
    };
    let Some(addr) = (host, port)
        .to_socket_addrs()
        .ok()
        .and_then(|mut a| a.next())
    else {
        return false;
    };
    matches!(
        TcpStream::connect_timeout(&addr, std::time::Duration::from_secs(2)),
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused
    )
}

/// The window label for a machine: its name, letters and digits only.
fn label(name: &str) -> String {
    let safe: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    format!("machine-{safe}")
}

/// The machine's page, on `thread` when one is asked for (S48 opens it).
fn page_url(peer: &Peer, thread: Option<&str>) -> Result<Url, String> {
    let mut page = Url::parse(&format!("{}/", peer.url)).map_err(|e| e.to_string())?;
    if let Some(t) = thread.map(str::trim).filter(|t| !t.is_empty()) {
        page.query_pairs_mut().append_pair("thread", t);
    }
    Ok(page)
}

/// Open the machine's page in its own window, or bring that window forward;
/// with `thread` (a thread on that machine, S76), on that thread.
#[tauri::command]
pub fn open_machine(
    app: AppHandle,
    name: String,
    url: String,
    thread: Option<String>,
) -> Result<(), String> {
    let peer = checked(&name, &url)?;
    let label = label(&peer.name);
    let page = page_url(&peer, thread.as_deref())?;
    if let Some(w) = app.get_webview_window(&label) {
        if thread.is_some() {
            w.navigate(page).map_err(|e| e.to_string())?;
        }
        let _ = w.unminimize();
        w.show().map_err(|e| e.to_string())?;
        return w.set_focus().map_err(|e| e.to_string());
    }
    let origin = page.origin();
    let opener = app.clone();
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(page))
        // The machine's own pages stay here; any other link goes to the
        // browser rather than taking the window somewhere else.
        .on_navigation(move |to| {
            if to.origin() == origin {
                return true;
            }
            if matches!(to.scheme(), "http" | "https") {
                let _ = opener.opener().open_url(to.as_str(), None::<&str>);
            }
            false
        })
        .title(format!("{}: Observatory", peer.name))
        .inner_size(1280.0, 820.0)
        .min_inner_size(420.0, 400.0)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_label_is_the_name_made_safe() {
        assert_eq!(label("pc"), "machine-pc");
        assert_eq!(label("Mac Studio/2"), "machine-Mac-Studio-2");
    }

    #[test]
    fn an_observatory_answer_is_connected_with_its_name_and_version() {
        assert_eq!(
            classify(
                0,
                200,
                r#"{"app":"observatory","name":"pc","version":"0.9.3"}"#,
                ""
            ),
            MachineCheck::Connected {
                name: Some("pc".into()),
                version: Some("0.9.3".into())
            }
        );
        // An older server's plain answer.
        assert_eq!(
            classify(0, 200, "ok", ""),
            MachineCheck::Connected {
                name: None,
                version: None
            }
        );
    }

    #[test]
    fn no_answer_is_asleep() {
        assert_eq!(
            classify(
                28,
                0,
                "",
                "curl: (28) Connection timed out after 5001 milliseconds"
            ),
            MachineCheck::Asleep {
                detail: "no answer in 5 seconds".into()
            }
        );
        assert_eq!(
            classify(
                6,
                0,
                "",
                "curl: (6) Could not resolve host: pc.example.ts.net"
            ),
            MachineCheck::Asleep {
                detail: "its address didn't resolve".into()
            }
        );
        assert_eq!(
            classify(7, 0, "", "curl: (7) Failed to connect: No route to host"),
            MachineCheck::Asleep {
                detail: "Failed to connect: No route to host".into()
            }
        );
    }

    #[test]
    fn an_answer_that_isnt_observatory_is_server_off() {
        let off = |exit, status, body, err| match classify(exit, status, body, err) {
            MachineCheck::ServerOff { detail } => detail,
            other => panic!("expected server off, got {other:?}"),
        };
        assert_eq!(
            off(
                7,
                0,
                "",
                "curl: (7) Failed to connect to 127.0.0.1 port 9: Connection refused"
            ),
            "it's awake, but nothing takes connections at that address"
        );
        assert_eq!(
            off(0, 502, "Bad Gateway", ""),
            "tailscale serve answered (502), but nothing is running behind it"
        );
        assert_eq!(
            off(0, 403, "answers only its owner", ""),
            "its owner check turned this app away (403)"
        );
        assert_eq!(off(0, 404, "", ""), "it answered with HTTP 404");
        assert_eq!(
            off(0, 200, "<html>hello</html>", ""),
            "something answered, but not Observatory"
        );
        assert_eq!(
            off(0, 200, r#"{"app":"other"}"#, ""),
            "something answered, but not Observatory"
        );
        assert_eq!(
            off(60, 0, "", "curl: (60) SSL certificate problem"),
            "it answered, but its HTTPS certificate didn't check out"
        );
    }

    /// A one-request HTTP server on 127.0.0.1 that answers `reply`; its address.
    fn answering(reply: &'static str) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = listener.accept() {
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let _ = s.write_all(reply.as_bytes());
            }
        });
        url
    }

    #[test]
    fn curl_s_answers_are_read_as_the_page_will_show_them() {
        let up = answering(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: 52\r\n\r\n{\"app\":\"observatory\",\"name\":\"pc\",\"version\":\"0.21.0\"}",
        );
        assert_eq!(
            probe(&up).unwrap(),
            MachineCheck::Connected {
                name: Some("pc".into()),
                version: Some("0.21.0".into())
            }
        );
        let gateway = answering(
            "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 11\r\n\r\nBad Gateway",
        );
        assert_eq!(
            probe(&gateway).unwrap(),
            MachineCheck::ServerOff {
                detail: "tailscale serve answered (502), but nothing is running behind it".into()
            }
        );
        // A port nothing listens on: the machine is up, its server isn't.
        let closed = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        assert_eq!(
            probe(&closed).unwrap(),
            MachineCheck::ServerOff {
                detail: "it's awake, but nothing takes connections at that address".into()
            }
        );
    }

    #[test]
    fn a_check_reads_as_its_state_on_the_page() {
        assert_eq!(
            serde_json::to_value(MachineCheck::ServerOff { detail: "x".into() }).unwrap(),
            serde_json::json!({ "state": "server_off", "detail": "x" })
        );
        assert_eq!(
            serde_json::to_value(MachineCheck::Connected {
                name: None,
                version: Some("1".into())
            })
            .unwrap(),
            serde_json::json!({ "state": "connected", "version": "1" })
        );
    }

    #[test]
    fn only_a_bare_http_address_is_opened_or_probed() {
        assert!(checked("pc", "https://pc.example.ts.net:7443").is_ok());
        assert!(checked("pc", "file:///etc/passwd").is_err());
        assert!(checked("pc", "https://evil.com/x?y").is_err());
    }

    #[test]
    fn a_thread_opens_as_the_pages_thread_link() {
        let pc = checked("pc", "https://pc.example.ts.net:7443").unwrap();
        assert_eq!(
            page_url(&pc, None).unwrap().as_str(),
            "https://pc.example.ts.net:7443/"
        );
        assert_eq!(
            page_url(&pc, Some("agent-4")).unwrap().as_str(),
            "https://pc.example.ts.net:7443/?thread=agent-4"
        );
        // Whatever an id holds stays in the query.
        assert_eq!(
            page_url(&pc, Some("a&b=c#d")).unwrap().as_str(),
            "https://pc.example.ts.net:7443/?thread=a%26b%3Dc%23d"
        );
    }
}
