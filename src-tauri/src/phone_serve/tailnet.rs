//! What tailscale says about this machine, for Settings › Machines › This Mac
//! (S74): whether it's there and logged in, this machine's tailnet name and
//! owner, where pc is, and what `tailscale serve` already sends where. The
//! parsing is pure; running the CLI is at the bottom. Tailnet only: nothing
//! here ever turns Funnel on.

use crate::serve::serve_host;
use serde_json::Value;
use std::path::PathBuf;
use std::process::{Command, Stdio};

/// This machine on the tailnet, from `tailscale status --json`.
#[derive(Debug, Default, PartialEq)]
pub struct Node {
    /// `BackendState`: "Running" when logged in and up.
    pub state: String,
    /// This machine's DNS name, `mac.example.ts.net`, without the dot.
    pub dns: Option<String>,
    /// The tailnet login this machine belongs to.
    pub owner: Option<String>,
    /// pc's DNS name, when pc is another machine on the tailnet.
    pub pc: Option<String>,
}

fn dns_of(node: &Value) -> Option<String> {
    node.get("DNSName")
        .and_then(Value::as_str)
        .map(|d| d.trim_end_matches('.').to_ascii_lowercase())
        .filter(|d| !d.is_empty())
}

/// Another machine called `name`, as scripts/lib/tailnet.sh finds it: by its
/// host name, or the first label of its DNS name. Never this machine.
fn peer_dns(status: &Value, name: &str) -> Option<String> {
    let peers = status.get("Peer")?.as_object()?;
    peers
        .values()
        .find(|p| {
            let host = p.get("HostName").and_then(Value::as_str).unwrap_or("");
            let first = dns_of(p).unwrap_or_default();
            host.eq_ignore_ascii_case(name) || first.split('.').next() == Some(name)
        })
        .and_then(dns_of)
}

pub fn parse_status(json: &str) -> Result<Node, String> {
    let status: Value = serde_json::from_str(json)
        .map_err(|_| "tailscale status didn't answer as expected".to_string())?;
    let me = status.get("Self");
    Ok(Node {
        state: status
            .get("BackendState")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        dns: me.and_then(dns_of),
        owner: crate::serve::owner_from_status(json),
        pc: peer_dns(&status, "pc"),
    })
}

/// What `tailscale serve status --json` says about serving `port` at
/// `https_port`.
#[derive(Debug, Default, PartialEq)]
pub struct Served {
    /// `host:port` that already proxies `/` to 127.0.0.1:`port`.
    pub host: Option<String>,
    /// That address is open to the internet through Funnel.
    pub funnel: bool,
    /// That address sends `/` to us and nothing else, so turning it off
    /// takes nothing else down.
    pub only_ours: bool,
    /// What `https_port` already sends elsewhere, when it isn't us.
    pub taken: Option<String>,
}

fn proxies_to(proxy: &str, port: u16) -> bool {
    let p = proxy.trim_end_matches('/');
    p == format!("http://127.0.0.1:{port}") || p == format!("http://localhost:{port}")
}

pub fn parse_served(json: &str, port: u16, https_port: u16) -> Served {
    let status: Value = serde_json::from_str(json).unwrap_or(Value::Null);
    let host = serve_host(json, port);
    let web = status.get("Web").and_then(Value::as_object);
    let entry = |h: &str| {
        web.and_then(|w| w.iter().find(|(k, _)| k.eq_ignore_ascii_case(h)))
            .map(|(_, v)| v)
    };
    let mut out = Served::default();
    if let Some(h) = &host {
        out.funnel = status
            .get("AllowFunnel")
            .and_then(Value::as_object)
            .is_some_and(|f| {
                f.iter()
                    .any(|(k, on)| k.eq_ignore_ascii_case(h) && on.as_bool() == Some(true))
            });
        out.only_ours = entry(h)
            .and_then(|e| e.get("Handlers"))
            .and_then(Value::as_object)
            .is_some_and(|hs| {
                hs.len() == 1
                    && hs
                        .get("/")
                        .and_then(|x| x.get("Proxy"))
                        .and_then(Value::as_str)
                        .is_some_and(|p| proxies_to(p, port))
            });
    }
    // The port we'd add, already in use for something else.
    let suffix = format!(":{https_port}");
    let tcp_used = status
        .get("TCP")
        .and_then(Value::as_object)
        .is_some_and(|t| t.contains_key(&https_port.to_string()));
    let elsewhere = web.and_then(|w| {
        w.iter()
            .filter(|(k, _)| k.ends_with(&suffix))
            .flat_map(|(_, e)| {
                e.get("Handlers")
                    .and_then(Value::as_object)
                    .into_iter()
                    .flatten()
            })
            .find_map(|(_, h)| {
                let p = h.get("Proxy").and_then(Value::as_str).unwrap_or("");
                (!proxies_to(p, port)).then(|| {
                    if p.is_empty() {
                        "something else".to_string()
                    } else {
                        p.to_string()
                    }
                })
            })
    });
    let ours_there = host.as_deref().is_some_and(|h| h.ends_with(&suffix));
    out.taken = match elsewhere {
        Some(p) => Some(p),
        None if tcp_used && !ours_there => Some("something else".into()),
        None => None,
    };
    out.host = host;
    out
}

/// The HTTPS port in a `host:port` address (443 without one).
pub fn https_port_of(host: &str) -> u16 {
    host.rsplit_once(':')
        .and_then(|(_, p)| p.parse().ok())
        .unwrap_or(443)
}

// ---- The CLI ----

/// The tailscale CLI: `OBSERVATORY_TAILSCALE` when it's somewhere odd, else
/// on the login shell's PATH, else where the Mac app, Homebrew or a package
/// puts it.
pub fn binary() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("OBSERVATORY_TAILSCALE").map(PathBuf::from) {
        return p.is_file().then_some(p);
    }
    let on_path = std::env::split_paths(crate::router::login_path())
        .map(|d| d.join("tailscale"))
        .find(|p| p.is_file());
    on_path.or_else(|| {
        [
            "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
            "/opt/homebrew/bin/tailscale",
            "/usr/local/bin/tailscale",
            "/usr/bin/tailscale",
        ]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
    })
}

/// Run `tailscale args…`: its output, or what went wrong in its words.
pub fn run(bin: &PathBuf, args: &[&str]) -> Result<String, String> {
    let out = Command::new(bin)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Couldn't run tailscale: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() {
            format!("tailscale {} failed", args.join(" "))
        } else {
            err
        })
    }
}

/// tailscale's refusal, with what to do about it: on Linux only root or the
/// operator may change what it serves.
pub fn explain(err: String) -> String {
    if err.contains("Access denied") || err.contains("--operator") {
        "Tailscale won't let this user change what it serves. Run \
         `sudo tailscale set --operator=$USER` once, then turn this off and on."
            .into()
    } else {
        err
    }
}

/// Put 127.0.0.1:`port` on the tailnet at `https_port`. Tailnet only, never
/// Funnel.
pub fn serve_on(bin: &PathBuf, https_port: u16, port: u16) -> Result<(), String> {
    run(
        bin,
        &[
            "serve",
            "--bg",
            &format!("--https={https_port}"),
            &format!("http://127.0.0.1:{port}"),
        ],
    )
    .map(|_| ())
    .map_err(explain)
}

pub fn serve_off(bin: &PathBuf, https_port: u16) -> Result<(), String> {
    run(bin, &["serve", &format!("--https={https_port}"), "off"])
        .map(|_| ())
        .map_err(explain)
}
