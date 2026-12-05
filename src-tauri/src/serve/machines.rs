//! The other machines a web client can switch to (S46). Each machine runs its
//! own `observatory serve` against its own nebula daemon, behind its own
//! `tailscale serve` address; this one only knows their names and addresses
//! (`--peer mac=https://…`) and says them to the page, which offers a switch
//! between them. The page goes to the other address itself, so a socket never
//! crosses from one machine to another and each keeps its own owner check.

use serde::Serialize;
use std::sync::OnceLock;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Peer {
    pub name: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Machines {
    /// This machine's name, as the switch shows it.
    pub here: String,
    pub peers: Vec<Peer>,
}

static MACHINES: OnceLock<Machines> = OnceLock::new();

pub fn set(machines: Machines) {
    let _ = MACHINES.set(machines);
}

pub fn get() -> Machines {
    MACHINES.get().cloned().unwrap_or_else(|| Machines {
        here: here_default(),
        peers: Vec::new(),
    })
}

/// Whether `origin` (a page's `Origin`) is one of the peers' addresses.
pub fn is_peer(origin: &str) -> bool {
    get()
        .peers
        .iter()
        .any(|p| p.url.eq_ignore_ascii_case(origin.trim_end_matches('/')))
}

/// `name=https://host:port`, the address of the other machine's page. Only
/// http(s), with a host, so the switch can never be made to go anywhere else.
pub fn parse_peer(spec: &str) -> Result<Peer, String> {
    let (name, url) = spec
        .split_once('=')
        .ok_or_else(|| format!("A peer is name=url, not {spec}"))?;
    let (name, url) = (name.trim(), url.trim().trim_end_matches('/'));
    if name.is_empty() {
        return Err(format!("A peer needs a name: {spec}"));
    }
    let host = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(|| format!("A peer's address starts with https:// : {url}"))?;
    if host.is_empty() || host.contains(['/', '?', '#', '@', ' ']) {
        return Err(format!(
            "A peer's address is just https://host[:port] : {url}"
        ));
    }
    Ok(Peer {
        name: name.to_string(),
        url: url.to_string(),
    })
}

/// Peers from every `--peer`, then from `OBSERVATORY_PEERS` (comma-separated)
/// when no flag gives any.
pub fn peers(args: &[String]) -> Result<Vec<Peer>, String> {
    let mut specs: Vec<String> = args
        .windows(2)
        .filter(|w| w[0] == "--peer")
        .map(|w| w[1].clone())
        .collect();
    if specs.is_empty() {
        if let Ok(env) = std::env::var("OBSERVATORY_PEERS") {
            specs = env
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect();
        }
    }
    specs.iter().map(|s| parse_peer(s)).collect()
}

/// The machine's short host name (`pc`, `bazils-macbook-pro`).
pub fn here_default() -> String {
    std::process::Command::new("hostname")
        .arg("-s")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|h| !h.is_empty())
        .unwrap_or_else(|| "This machine".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn a_peer_is_a_name_and_an_https_address() {
        assert_eq!(
            parse_peer("mac=https://mac.example.ts.net:7443/").unwrap(),
            Peer {
                name: "mac".into(),
                url: "https://mac.example.ts.net:7443".into()
            }
        );
        assert!(parse_peer("https://mac.example.ts.net").is_err());
        assert!(parse_peer("=https://mac.example.ts.net").is_err());
        assert!(parse_peer("mac=javascript:alert(1)").is_err());
        assert!(parse_peer("mac=https://evil.com/x").is_err());
        assert!(parse_peer("mac=https://me@evil.com").is_err());
    }

    #[test]
    fn every_peer_flag_counts() {
        let got = peers(&s(&[
            "--peer",
            "mac=https://a.ts.net:7443",
            "--port",
            "1",
            "--peer",
            "pc=https://b.ts.net",
        ]))
        .unwrap();
        assert_eq!(
            got.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
            ["mac", "pc"]
        );
    }

    #[test]
    fn only_a_listed_peer_reads_alive() {
        set(Machines {
            here: "pc".into(),
            peers: vec![parse_peer("mac=https://mac.example.ts.net:7443").unwrap()],
        });
        assert!(is_peer("https://mac.example.ts.net:7443"));
        assert!(!is_peer("https://evil.example.com"));
        assert!(!is_peer("https://mac.example.ts.net"));
    }
}
