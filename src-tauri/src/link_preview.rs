//! A card for a link in a reply, asked for when you hover it: a GitHub pull
//! request, issue or repo through the GitHub CLI, any other page from its
//! title and description. Only public hosts: a link to localhost, a private
//! address or a tailnet name is never fetched, and every redirect is checked
//! the same way. Anything that goes wrong is just no card.
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/renderer/src/components/native-chat/links/previews/

use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// How long a card is kept, and how many.
const KEEP_FOR: Duration = Duration::from_secs(30 * 60);
const KEEP_AT_MOST: usize = 500;
/// A page's first this-many bytes are enough for its head.
const MAX_PAGE: usize = 512 * 1024;
const MAX_REDIRECTS: usize = 3;
const FETCH_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreview {
    /// "github" or "web".
    kind: &'static str,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    /// The site's name, else its host.
    site: String,
    /// A pull request's or issue's: "open", "closed", "merged" or "draft".
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    number: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    author: Option<String>,
}

/// The host and port of an http(s) URL, or None for anything else: another
/// scheme, a user name in it, no host.
fn host_of(url: &str) -> Option<(String, u16)> {
    let (scheme, rest) = url.split_once("://")?;
    let default = match scheme.to_ascii_lowercase().as_str() {
        "https" => 443,
        "http" => 80,
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next()?;
    // "https://good.com@evil.local/" names evil.local: never worth the risk.
    if authority.contains('@') || authority.is_empty() {
        return None;
    }
    let (host, port) = if let Some(v6) = authority.strip_prefix('[') {
        let (h, after) = v6.split_once(']')?;
        (h.to_string(), after.strip_prefix(':'))
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), Some(p)),
            None => (authority.to_string(), None),
        }
    };
    let port = match port {
        Some(p) => p.parse().ok()?,
        None => default,
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    (!host.is_empty()).then_some((host, port))
}

/// Names that only mean something on this machine or a private network.
const PRIVATE_SUFFIXES: [&str; 10] = [
    ".localhost",
    ".local",
    ".internal",
    ".lan",
    ".home",
    ".home.arpa",
    ".corp",
    ".intranet",
    ".ts.net",
    ".tailscale.net",
];

/// Whether `host` may be asked for at all, before it's looked up: a name
/// with a dot and no private suffix, or a public address.
pub fn public_name(host: &str) -> bool {
    if let Ok(ip) = host.parse::<IpAddr>() {
        return public_ip(ip);
    }
    host != "localhost"
        && host.contains('.')
        && !PRIVATE_SUFFIXES.iter().any(|s| host.ends_with(s))
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
}

/// An address out on the internet: not loopback, private, link-local, the
/// carrier-grade NAT range tailnets use, multicast or reserved.
pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => public_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public_v4(v4);
            }
            let first = v6.segments()[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                // Unique local (fc00::/7, Tailscale's fd7a:…) and link-local.
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80
                // Documentation.
                || (first == 0x2001 && v6.segments()[1] == 0x0db8))
        }
    }
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || a == 0
        // Carrier-grade NAT, where Tailscale gives out addresses.
        || (a == 100 && (64..128).contains(&b))
        // Reserved for future use.
        || a >= 240)
}

/// Where to fetch `url` from: its host's first address, once every address
/// it resolves to is public. A name that resolves anywhere private (or
/// doesn't resolve) is never fetched.
fn resolve(host: &str, port: u16) -> Option<SocketAddr> {
    if !public_name(host) {
        return None;
    }
    let addrs: Vec<SocketAddr> = (host, port).to_socket_addrs().ok()?.collect();
    (!addrs.is_empty() && addrs.iter().all(|a| public_ip(a.ip()))).then(|| addrs[0])
}

/// A GitHub link's owner, repo and what it points at.
#[derive(Debug, PartialEq)]
enum GitHub {
    Repo(String, String),
    Pull(String, String, u64),
    Issue(String, String, u64),
}

fn github_of(url: &str) -> Option<GitHub> {
    let (host, _) = host_of(url)?;
    if host != "github.com" && host != "www.github.com" {
        return None;
    }
    let path = url.split_once("://")?.1;
    let path = path.split(['?', '#']).next()?;
    let parts: Vec<&str> = path.split('/').skip(1).filter(|p| !p.is_empty()).collect();
    let name = |s: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    };
    let (owner, repo) = (parts.first()?, parts.get(1)?);
    if !name(owner) || !name(repo) {
        return None;
    }
    let (o, r) = (owner.to_string(), repo.trim_end_matches(".git").to_string());
    match (
        parts.get(2).copied(),
        parts.get(3).and_then(|n| n.parse().ok()),
    ) {
        (None, _) => Some(GitHub::Repo(o, r)),
        (Some("pull"), Some(n)) => Some(GitHub::Pull(o, r, n)),
        (Some("issues"), Some(n)) => Some(GitHub::Issue(o, r, n)),
        _ => None,
    }
}

/// What the GitHub CLI says about it, signed in as you: private repos too.
fn github_preview(link: &GitHub) -> Option<LinkPreview> {
    let (path, number) = match link {
        GitHub::Repo(o, r) => (format!("repos/{o}/{r}"), None),
        GitHub::Pull(o, r, n) => (format!("repos/{o}/{r}/pulls/{n}"), Some(*n)),
        GitHub::Issue(o, r, n) => (format!("repos/{o}/{r}/issues/{n}"), Some(*n)),
    };
    let out = crate::gh::gh(&std::env::temp_dir(), &["api", &path]).ok()?;
    let v: serde_json::Value = serde_json::from_str(&out).ok()?;
    let text = |k: &str| v.get(k).and_then(|t| t.as_str()).map(str::to_string);
    let site = match link {
        GitHub::Repo(o, r) | GitHub::Pull(o, r, _) | GitHub::Issue(o, r, _) => format!("{o}/{r}"),
    };
    if number.is_none() {
        return Some(LinkPreview {
            kind: "github",
            title: text("full_name")?,
            description: text("description").filter(|d| !d.is_empty()),
            site: "GitHub".into(),
            ..LinkPreview::default()
        });
    }
    let state = if v.get("merged").and_then(|m| m.as_bool()) == Some(true) {
        "merged".to_string()
    } else if v.get("draft").and_then(|d| d.as_bool()) == Some(true)
        && text("state").as_deref() == Some("open")
    {
        "draft".to_string()
    } else {
        text("state")?
    };
    let body = text("body").map(|b| clip(&b.split_whitespace().collect::<Vec<_>>().join(" "), 240));
    Some(LinkPreview {
        kind: "github",
        title: text("title")?,
        description: body.filter(|b| !b.is_empty()),
        site,
        state: Some(state),
        number,
        author: v
            .pointer("/user/login")
            .and_then(|u| u.as_str())
            .map(str::to_string),
    })
}

fn clip(s: &str, max: usize) -> String {
    let s = s.trim();
    match s.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", s[..i].trim_end()),
        None => s.to_string(),
    }
}

/// `curl` with nothing followed on its own: the page's first `MAX_PAGE`
/// bytes, its status and where it redirects to.
fn curl(url: &str, host: &str, port: u16, at: SocketAddr) -> Option<(Vec<u8>, u16, String)> {
    let bin = ["/usr/bin/curl", "/bin/curl"]
        .into_iter()
        .find(|p| std::path::Path::new(p).exists())
        .unwrap_or("curl");
    let pin = match at.ip() {
        IpAddr::V6(ip) => format!("{host}:{port}:[{ip}]"),
        IpAddr::V4(ip) => format!("{host}:{port}:{ip}"),
    };
    let mut child = Command::new(bin)
        .args([
            "--silent",
            "--compressed",
            "--max-redirs",
            "0",
            "--proto",
            "=http,https",
        ])
        .args(["--max-time", &FETCH_TIMEOUT.as_secs().to_string()])
        .args(["--resolve", &pin])
        .args(["-A", "Mozilla/5.0 (compatible; link preview)"])
        .args(["-H", "Accept: text/html,application/xhtml+xml"])
        .args(["-o", "-", "-w", "\n%{http_code}\n%{redirect_url}"])
        .arg("--")
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = Vec::new();
    child.stdout.take()?.read_to_end(&mut out).ok()?;
    let _ = child.wait();
    // The last two lines are curl's own: the status, then the redirect.
    let mut tail = out.rsplitn(3, |b| *b == b'\n');
    let redirect = String::from_utf8_lossy(tail.next()?).trim().to_string();
    let status = String::from_utf8_lossy(tail.next()?).trim().parse().ok()?;
    let mut body = tail.next().unwrap_or_default().to_vec();
    body.truncate(MAX_PAGE);
    Some((body, status, redirect))
}

/// A page's title and description, from its head.
fn web_preview(url: &str) -> Option<LinkPreview> {
    let mut url = url.to_string();
    for _ in 0..=MAX_REDIRECTS {
        let (host, port) = host_of(&url)?;
        let at = resolve(&host, port)?;
        let (body, status, redirect) = curl(&url, &host, port, at)?;
        if (300..400).contains(&status) && !redirect.is_empty() {
            url = redirect;
            continue;
        }
        if !(200..300).contains(&status) {
            return None;
        }
        return page_preview(&String::from_utf8_lossy(&body), &host);
    }
    None
}

/// What a page's head says about it: its og: title and description, else
/// its <title> and meta description.
fn page_preview(html: &str, host: &str) -> Option<LinkPreview> {
    let head = match html.to_ascii_lowercase().find("</head") {
        Some(end) => &html[..end],
        None => html,
    };
    let metas = metas(head);
    let meta = |keys: &[&str]| {
        keys.iter()
            .find_map(|k| metas.get(*k))
            .map(|v| clip(&unescape(v), 300))
            .filter(|v| !v.is_empty())
    };
    let title = meta(&["og:title", "twitter:title"]).or_else(|| {
        let lower = head.to_ascii_lowercase();
        let from = lower.find("<title")?;
        let from = from + head[from..].find('>')? + 1;
        let to = from + lower[from..].find("</title")?;
        Some(clip(&unescape(&head[from..to]), 200)).filter(|t| !t.is_empty())
    })?;
    Some(LinkPreview {
        kind: "web",
        title,
        description: meta(&["og:description", "description", "twitter:description"]),
        site: meta(&["og:site_name"])
            .unwrap_or_else(|| host.trim_start_matches("www.").to_string()),
        ..LinkPreview::default()
    })
}

/// Every <meta> in `head` with a name or property and content, by that
/// name, lower case.
fn metas(head: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let lower = head.to_ascii_lowercase();
    let mut at = 0;
    while let Some(i) = lower[at..].find("<meta") {
        let from = at + i;
        let Some(len) = lower[from..].find('>') else {
            break;
        };
        let tag = &head[from..from + len];
        let attr = |name: &str| attr_of(tag, name);
        if let (Some(key), Some(content)) =
            (attr("property").or_else(|| attr("name")), attr("content"))
        {
            out.entry(key.to_ascii_lowercase()).or_insert(content);
        }
        at = from + len;
    }
    out
}

/// An attribute's value in a tag, quoted either way.
fn attr_of(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut search = 0;
    while let Some(i) = lower[search..].find(name) {
        let at = search + i;
        search = at + name.len();
        // A whole attribute name, not the end of another's.
        if !lower[..at].ends_with(|c: char| c.is_whitespace()) {
            continue;
        }
        let rest = lower[at + name.len()..].trim_start();
        let Some(rest) = rest.strip_prefix('=') else {
            continue;
        };
        let offset = tag.len() - rest.len();
        let value = tag[offset..].trim_start();
        let quote = value.chars().next()?;
        return if quote == '"' || quote == '\'' {
            value[1..].split(quote).next().map(str::to_string)
        } else {
            value
                .split(|c: char| c.is_whitespace() || c == '>')
                .next()
                .map(str::to_string)
        };
    }
    None
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Cards asked for, by URL, with when: none is kept too, so a link with no
/// card isn't asked about again on every hover.
type Cache = Mutex<HashMap<String, (Instant, Option<LinkPreview>)>>;

fn cache() -> &'static Cache {
    static CACHE: OnceLock<Cache> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// A card for `url`, or none: kept for half an hour either way, so hovering
/// the same link again asks nothing.
#[tauri::command]
pub async fn link_preview(url: String) -> Option<LinkPreview> {
    let (host, _) = host_of(&url)?;
    if !public_name(&host) {
        return None;
    }
    if let Some((at, got)) = cache().lock().ok()?.get(&url) {
        if at.elapsed() < KEEP_FOR {
            return got.clone();
        }
    }
    let asked = url.clone();
    let got = tauri::async_runtime::spawn_blocking(move || {
        github_of(&asked)
            .and_then(|g| github_preview(&g))
            .or_else(|| web_preview(&asked))
    })
    .await
    .ok()
    .flatten();
    if let Ok(mut c) = cache().lock() {
        if c.len() >= KEEP_AT_MOST {
            c.retain(|_, (at, _)| at.elapsed() < KEEP_FOR);
            if c.len() >= KEEP_AT_MOST {
                c.clear();
            }
        }
        c.insert(url, (Instant::now(), got.clone()));
    }
    got
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_http_links_with_a_plain_host_are_read() {
        assert_eq!(
            host_of("https://example.com/a?b#c"),
            Some(("example.com".into(), 443))
        );
        assert_eq!(
            host_of("http://Example.COM:8080/"),
            Some(("example.com".into(), 8080))
        );
        assert_eq!(
            host_of("https://[2606:4700::1]/x"),
            Some(("2606:4700::1".into(), 443))
        );
        assert_eq!(host_of("ftp://example.com/"), None);
        assert_eq!(host_of("file:///etc/passwd"), None);
        assert_eq!(
            host_of("https://good.com@evil.example/"),
            None,
            "a user name could hide the host"
        );
        assert_eq!(host_of("https://example.com:99999/"), None);
        assert_eq!(host_of("https:///nohost"), None);
    }

    #[test]
    fn private_and_tailnet_hosts_are_never_asked_for() {
        for host in [
            "localhost",
            "app.localhost",
            "printer.local",
            "build.internal",
            "pc.tail1234.ts.net",
            "nas.home.arpa",
            "router",
            "10.0.0.5",
            "192.168.1.1",
            "172.20.3.4",
            "127.0.0.1",
            "169.254.169.254",
            "100.100.100.100",
            "0.0.0.0",
            "::1",
            "fd7a:115c:a1e0::1",
            "fe80::1",
            "::ffff:10.0.0.1",
            "under_score.example",
        ] {
            assert!(!public_name(host), "{host} must not be fetched");
        }
        for host in [
            "github.com",
            "docs.rs",
            "8.8.8.8",
            "2606:4700::1111",
            "100.128.0.1",
        ] {
            assert!(public_name(host), "{host} is public");
        }
    }

    #[test]
    fn a_name_that_resolves_somewhere_private_is_not_fetched() {
        // Resolves through the system, with no network needed.
        assert_eq!(resolve("localhost", 80), None);
        assert_eq!(resolve("127.0.0.1", 80), None);
    }

    #[test]
    fn github_links_say_what_they_point_at() {
        assert_eq!(
            github_of("https://github.com/example/storefront/pull/221"),
            Some(GitHub::Pull("example".into(), "storefront".into(), 221))
        );
        assert_eq!(
            github_of("https://github.com/example/storefront/issues/214#issuecomment-1"),
            Some(GitHub::Issue("example".into(), "storefront".into(), 214))
        );
        assert_eq!(
            github_of("https://github.com/example/storefront"),
            Some(GitHub::Repo("example".into(), "storefront".into()))
        );
        assert_eq!(
            github_of("https://github.com/example/storefront/blob/main/a.ts"),
            None
        );
        assert_eq!(github_of("https://github.com/example"), None);
        assert_eq!(github_of("https://gitlab.com/example/storefront"), None);
        assert_eq!(github_of("https://github.com/ex;ample/x"), None);
    }

    #[test]
    fn a_page_reads_its_title_and_description_from_its_head() {
        let html = r#"<html><head>
            <title>Fallback &amp; title</title>
            <meta property="og:title" content="Slugs, explained">
            <meta name="description" content='How shops &quot;spell&quot; names'>
            <META NAME="og:site_name" CONTENT="Example Docs">
            </head><body><meta name="description" content="not this"></body></html>"#;
        let p = page_preview(html, "docs.example.com").unwrap();
        assert_eq!(p.title, "Slugs, explained");
        assert_eq!(p.description.as_deref(), Some("How shops \"spell\" names"));
        assert_eq!(p.site, "Example Docs");
        let bare = page_preview("<title>\n  Just a title\n</title>", "www.example.com").unwrap();
        assert_eq!(
            (bare.title.as_str(), bare.site.as_str(), bare.description),
            ("Just a title", "example.com", None)
        );
        assert_eq!(page_preview("<p>no head at all</p>", "x.com"), None);
    }

    #[test]
    fn attributes_are_read_whole() {
        assert_eq!(
            attr_of(r#"<meta data-name="x" name="y" content="z""#, "name").as_deref(),
            Some("y")
        );
        assert_eq!(
            attr_of("<meta name=keywords content=a>", "content").as_deref(),
            Some("a")
        );
        assert_eq!(attr_of("<meta>", "content"), None);
    }
}
