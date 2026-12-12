//! The Mac app's machine switch (S47, machines.tsx): whether another machine's
//! `observatory serve` answers, and its page in a window of its own. The
//! window is a plain web page with no access to the app's commands (no
//! capability names it), and the server's owner check still applies to it,
//! as it does to a browser on the tailnet.

use crate::serve::machines::{parse_peer, Peer};
use std::process::{Command, Stdio};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// Long enough for a slow tailnet hop; a sleeping machine never answers.
const PROBE_SECS: &str = "5";

fn checked(name: &str, url: &str) -> Result<Peer, String> {
    parse_peer(&format!("{name}={url}"))
}

/// Whether `url`'s `/alive` answers 200. A machine that's asleep doesn't
/// answer; one that's awake with its server off answers through tailscale
/// serve with an error.
#[tauri::command]
pub async fn machine_alive(url: String) -> Result<bool, String> {
    let peer = checked("peer", &url)?;
    tauri::async_runtime::spawn_blocking(move || {
        let out = Command::new("/usr/bin/curl")
            .args(["-q", "--silent", "--output", "/dev/null"])
            .args(["--write-out", "%{http_code}"])
            .args(["--max-time", PROBE_SECS, "--max-redirs", "0"])
            .args(["--proto", "=http,https"])
            .arg("--")
            .arg(format!("{}/alive", peer.url))
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output();
        Ok(matches!(out, Ok(o) if o.stdout == b"200"))
    })
    .await
    .map_err(|e| e.to_string())?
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
