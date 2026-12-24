//! The desktop paired with other machines (S76), whose projects and threads
//! join this app's list (S44, hubs.ts). Pairing is the phone's (S55):
//! `observatory pair` on the other machine gives a code, traded here for a
//! device token by `POST /pair`. The token is kept in the macOS Keychain (a
//! 0600 file elsewhere), never in the prefs, and the webview asks for it only
//! to open that machine's socket, where it goes as a subprotocol
//! (serve/auth.rs). HTTP goes by curl, as `machine_alive` does, with its
//! config on stdin so a token is never in the process list.

use crate::serve::machines::parse_peer;
use serde::Serialize;
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

const TIMEOUT_SECS: u32 = 10;

/// `https://host[:port]`, as S47's machines are written; refused otherwise.
pub(crate) fn base(url: &str) -> Result<String, String> {
    parse_peer(&format!("machine={url}")).map(|p| p.url)
}

/// A curl config value: quoted, with `\` and `"` escaped.
pub(crate) fn quote(s: &str) -> String {
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n");
    format!("\"{escaped}\"")
}

/// curl's config for one call, read from its stdin.
fn curl_config(url: &str, token: Option<&str>, body: Option<&str>) -> String {
    curl_config_within(url, token, body, TIMEOUT_SECS)
}

pub(crate) fn curl_config_within(
    url: &str,
    token: Option<&str>,
    body: Option<&str>,
    secs: u32,
) -> String {
    let proto = if url.starts_with("https://") {
        "=https"
    } else {
        "=http"
    };
    let mut lines = vec![
        format!("url = {}", quote(url)),
        "silent".into(),
        format!("max-time = {secs}"),
        "max-redirs = 0".into(),
        format!("proto = {}", quote(proto)),
        format!(
            "user-agent = {}",
            quote(&format!("observatory/{}", env!("CARGO_PKG_VERSION")))
        ),
        format!("write-out = {}", quote("\n%{http_code}")),
    ];
    if let Some(t) = token {
        lines.push(format!(
            "header = {}",
            quote(&format!("Authorization: Bearer {t}"))
        ));
    }
    if let Some(b) = body {
        lines.push(format!(
            "header = {}",
            quote("Content-Type: application/json")
        ));
        lines.push(format!("data-binary = {}", quote(b)));
    }
    lines.join("\n") + "\n"
}

/// The status and body of one request; an error when it got no answer.
fn fetch(url: &str, token: Option<&str>, body: Option<&str>) -> Result<(u16, String), String> {
    fetch_within(url, token, body, TIMEOUT_SECS)
}

/// `fetch`, waiting up to `secs` (starting a thread there can take longer).
pub(crate) fn fetch_within(
    url: &str,
    token: Option<&str>,
    body: Option<&str>,
    secs: u32,
) -> Result<(u16, String), String> {
    run_curl(&curl_config_within(url, token, body, secs))
}

/// One request, as `config` says it: its status and body.
pub(crate) fn run_curl(config: &str) -> Result<(u16, String), String> {
    // -q first: no ~/.curlrc, which could send the token elsewhere.
    let mut child = Command::new("curl")
        .args(["-q", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Couldn't run curl: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(config.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout);
    let (body, code) = text.rsplit_once('\n').unwrap_or(("", &text));
    match code.trim().parse::<u16>() {
        Ok(c) if c != 0 => Ok((c, body.to_string())),
        _ => Err(
            "It didn't answer. Is it awake, on the tailnet, and running observatory serve?".into(),
        ),
    }
}

/// The server's own words for a refusal (a JSON string or plain text).
pub(crate) fn said(body: &str) -> String {
    match serde_json::from_str::<Value>(body) {
        Ok(Value::String(s)) => s,
        _ => body.trim().chars().take(200).collect(),
    }
}

/// What this machine calls itself when pairing, and how it knows its own
/// `observatory serve`: `OBSERVATORY_NAME` (as serve's `--name` reads it),
/// else the name set in Settings › Machines, else the short host name.
pub(crate) fn here_name() -> String {
    std::env::var("OBSERVATORY_NAME")
        .ok()
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(crate::serve::machines::here)
}

/// Whether a server that calls itself `name`, at `url`, is this machine's
/// own: its name is ours, or its address is our host's.
fn is_self(name: &str, url: &str, here: &str) -> bool {
    let host = url.split_once("://").map(|(_, h)| h).unwrap_or(url);
    let short = host.split([':', '.']).next().unwrap_or("");
    name.trim().eq_ignore_ascii_case(here) || short.eq_ignore_ascii_case(here)
}

// ---- The token, per machine ----

/// Where a machine's token is filed: its address made plain.
fn account(url: &str) -> String {
    url.split_once("://")
        .map(|(_, h)| h)
        .unwrap_or(url)
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// A token as the server makes them (base64url), so it can't break out of
/// the Keychain command it's written into.
fn plain_token(t: &str) -> bool {
    !t.is_empty()
        && t.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[cfg(target_os = "macos")]
mod store {
    use super::*;
    const SERVICE: &str = "dev.bazil.observatory.machine";

    pub fn save(account: &str, token: &str) -> Result<(), String> {
        // `security -i` reads the command from stdin, so the token isn't in
        // the process list.
        let mut child = Command::new("/usr/bin/security")
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Couldn't run security: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let line = format!("add-generic-password -U -s {SERVICE} -a {account} -w {token}\n");
            stdin
                .write_all(line.as_bytes())
                .map_err(|e| e.to_string())?;
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if out.status.success() && out.stderr.is_empty() {
            Ok(())
        } else {
            Err(format!(
                "Couldn't keep the token in the Keychain: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ))
        }
    }

    pub fn load(account: &str) -> Option<String> {
        let out = Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", SERVICE, "-a", account, "-w"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        let t = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (out.status.success() && !t.is_empty()).then_some(t)
    }

    pub fn forget(account: &str) {
        let _ = Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", SERVICE, "-a", account])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

/// Elsewhere (Linux, the always-on PC): one file only this user reads.
#[cfg(not(target_os = "macos"))]
mod store {
    use super::*;
    use std::path::PathBuf;

    fn file() -> Result<PathBuf, String> {
        crate::app_dirs::config_dir().map(|d| d.join("machine-tokens.json"))
    }

    pub fn save(account: &str, token: &str) -> Result<(), String> {
        save_in(&file()?, account, token)
    }

    pub fn load(account: &str) -> Option<String> {
        load_in(&file().ok()?, account)
    }

    pub fn forget(account: &str) {
        if let Ok(f) = file() {
            let _ = forget_in(&f, account);
        }
    }
}

fn read_tokens(file: &Path) -> serde_json::Map<String, Value> {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

/// Write the tokens, readable only by this user, in one step.
fn write_tokens(file: &Path, tokens: &serde_json::Map<String, Value>) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = file.with_extension("json.tmp");
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp).map_err(|e| e.to_string())?;
    f.write_all(Value::Object(tokens.clone()).to_string().as_bytes())
        .map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn save_in(file: &Path, account: &str, token: &str) -> Result<(), String> {
    let mut tokens = read_tokens(file);
    tokens.insert(account.into(), Value::String(token.into()));
    write_tokens(file, &tokens)
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn load_in(file: &Path, account: &str) -> Option<String> {
    read_tokens(file)
        .get(account)
        .and_then(Value::as_str)
        .map(String::from)
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn forget_in(file: &Path, account: &str) -> Result<(), String> {
    let mut tokens = read_tokens(file);
    if tokens.remove(account).is_some() {
        write_tokens(file, &tokens)?;
    }
    Ok(())
}

// ---- Commands ----

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// `GET /hello`, with this machine's token when it has one.
#[derive(Serialize)]
pub struct Hello {
    /// The token was refused: that machine removed this one.
    revoked: bool,
    hello: Value,
}

#[tauri::command]
pub async fn machine_hello(url: String) -> Result<Hello, String> {
    let url = base(&url)?;
    blocking(move || {
        let token = store::load(&account(&url));
        let (code, body) = fetch(&format!("{url}/hello"), token.as_deref(), None)?;
        match code {
            200 => Ok(Hello {
                revoked: false,
                hello: serde_json::from_str(&body).map_err(|_| {
                    "It answered, but not as Observatory does. Is the address right?".to_string()
                })?,
            }),
            401 => Ok(Hello {
                revoked: true,
                hello: Value::Null,
            }),
            404 => Err("Its Observatory is too old to pair with. Update Observatory there.".into()),
            _ => Err(said(&body)),
        }
    })
    .await
}

#[derive(Serialize)]
pub struct Paired {
    /// What that machine calls itself (its `/hello`).
    name: String,
    /// This Mac's id in that machine's list of paired devices.
    device: String,
}

/// Trade a code from `observatory pair` on that machine for a token, and
/// keep it. Refuses this machine's own server.
#[tauri::command]
pub async fn pair_machine(url: String, code: String) -> Result<Paired, String> {
    let url = base(&url)?;
    blocking(move || {
        let (status, body) = fetch(&format!("{url}/hello"), None, None)?;
        if status != 200 {
            return Err(said(&body));
        }
        let hello: Value = serde_json::from_str(&body)
            .map_err(|_| "It answered, but not as Observatory does.".to_string())?;
        let name = hello["name"].as_str().unwrap_or("").to_string();
        if is_self(&name, &url, &here_name()) {
            return Err(format!(
                "That's this machine's own Observatory ({name}). Pair another machine."
            ));
        }
        let ask = json!({ "code": code, "name": here_name() }).to_string();
        let (status, body) = fetch(&format!("{url}/pair"), None, Some(&ask))?;
        if status != 200 {
            return Err(said(&body));
        }
        let got: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
        let token = got["token"].as_str().unwrap_or("");
        if !plain_token(token) {
            return Err("It paired, but sent a token that doesn't look like one.".into());
        }
        store::save(&account(&url), token)?;
        Ok(Paired {
            name,
            device: got["id"].as_str().unwrap_or("").to_string(),
        })
    })
    .await
}

/// This machine's token for the one at `url`, while it's paired: for
/// starting a thread there (spawn_on/).
pub(crate) fn token_for(url: &str) -> Option<String> {
    store::load(&account(&base(url).ok()?))
}

/// The token for that machine's socket, while it's paired.
#[tauri::command]
pub async fn machine_token(url: String) -> Result<Option<String>, String> {
    let url = base(&url)?;
    blocking(move || Ok(store::load(&account(&url)))).await
}

/// Unpair: ask that machine to drop this one (when it's reached), then
/// forget the token here either way.
#[tauri::command]
pub async fn forget_machine(url: String, device: Option<String>) -> Result<(), String> {
    let url = base(&url)?;
    blocking(move || {
        let acct = account(&url);
        if let (Some(id), Some(token)) = (device.filter(|d| plain_token(d)), store::load(&acct)) {
            let _ = fetch_delete(&format!("{url}/pair/devices/{id}"), &token);
        }
        store::forget(&acct);
        Ok(())
    })
    .await
}

fn fetch_delete(url: &str, token: &str) -> Result<(u16, String), String> {
    let mut child = Command::new("curl")
        .args(["-q", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Couldn't run curl: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let config = curl_config(url, Some(token), None) + "request = \"DELETE\"\n";
        let _ = stdin.write_all(config.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout);
    let (body, code) = text.rsplit_once('\n').unwrap_or(("", &text));
    Ok((code.trim().parse().unwrap_or(0), body.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_bare_http_address_is_paired_with() {
        assert_eq!(
            base("https://pc.example.ts.net:7443/").unwrap(),
            "https://pc.example.ts.net:7443"
        );
        assert!(base("file:///etc/passwd").is_err());
        assert!(base("https://evil.com/x?y").is_err());
        assert!(base("https://me@evil.com").is_err());
    }

    #[test]
    fn this_machines_own_server_is_known_by_its_name_or_host() {
        assert!(is_self("Mac", "https://other.example.ts.net:7443", "mac"));
        assert!(is_self("studio", "https://mac.example.ts.net:7443", "mac"));
        assert!(!is_self("pc", "https://pc.example.ts.net:7443", "mac"));
        assert!(!is_self(
            "sandbox-pc",
            "http://127.0.0.1:7685",
            "sandbox-mac"
        ));
    }

    #[test]
    fn the_token_goes_in_a_header_on_stdin_and_the_body_as_data() {
        let c = curl_config(
            "https://pc.example.ts.net:7443/pair",
            Some("tok"),
            Some(r#"{"code":"AB"}"#),
        );
        assert!(c.contains("url = \"https://pc.example.ts.net:7443/pair\"\n"));
        assert!(c.contains("proto = \"=https\"\n"));
        assert!(c.contains("max-redirs = 0\n"));
        assert!(c.contains("header = \"Authorization: Bearer tok\"\n"));
        assert!(c.contains("data-binary = \"{\\\"code\\\":\\\"AB\\\"}\"\n"));
        let plain = curl_config("http://127.0.0.1:7685/hello", None, None);
        assert!(plain.contains("proto = \"=http\"\n"));
        assert!(!plain.contains("Authorization"));
        assert!(!plain.contains("data-binary"));
    }

    #[test]
    fn a_machines_token_is_filed_by_its_address_and_only_a_plain_one_is_kept() {
        assert_eq!(
            account("https://pc.example.ts.net:7443"),
            "pc.example.ts.net_7443"
        );
        assert!(plain_token("AbC-123_x"));
        assert!(!plain_token("a b"));
        assert!(!plain_token("a\nadd-generic-password"));
        assert!(!plain_token(""));
    }

    #[test]
    fn tokens_are_kept_per_machine_in_a_file_only_this_user_reads() {
        let dir = std::env::temp_dir().join(format!("obs-machine-tokens-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("machine-tokens.json");
        save_in(&file, "pc_7443", "one").unwrap();
        save_in(&file, "studio_7443", "two").unwrap();
        save_in(&file, "pc_7443", "three").unwrap();
        assert_eq!(load_in(&file, "pc_7443").as_deref(), Some("three"));
        assert_eq!(load_in(&file, "studio_7443").as_deref(), Some("two"));
        forget_in(&file, "pc_7443").unwrap();
        assert_eq!(load_in(&file, "pc_7443"), None);
        assert_eq!(load_in(&file, "studio_7443").as_deref(), Some("two"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&file).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_refusal_is_said_in_the_servers_words() {
        assert_eq!(said("\"That code isn't right.\""), "That code isn't right.");
        assert_eq!(said("Not found\n"), "Not found");
    }
}
