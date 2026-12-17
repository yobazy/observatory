//! Settings › Machines › This Mac (S74): "Let my phone connect", as Orca's
//! Settings › Mobile does. The switch runs this app's own binary as
//! `observatory serve` (S40) with the flags scripts/serve-mac.sh gives it,
//! handed to launchd on a Mac (that script's LaunchAgent) or a systemd user
//! unit on Linux, which restart it if it crashes and start it at login, so it
//! outlives the window and the app (service.rs). Then `tailscale serve` puts
//! it on the tailnet at :7443, never Funnel (tailnet.rs). A server already
//! there, such as the one serve-mac.sh installed, is adopted, not fought.
//!
//! Which app runs it: the released app and Observatory Dev (scripts/dev-app.sh)
//! each hand the switch's server to their own binary when they start, if it
//! runs another binary or version. The one exception keeps the two from
//! taking it back and forth: the released app leaves a server that runs
//! Observatory Dev's binary be, so once you use Dev the phone stays on it
//! (turn the switch off and on in the released app to take it back). A
//! debug build (`npm run tauri dev`, the sandbox) never takes it over.
//! The server reads the prefs and paired devices of the app whose binary it
//! is (app_dirs), so Dev's server pairs and pushes from Dev's folder.
//! Pairing a phone and the paired devices go through that server's own
//! routes (S55) on 127.0.0.1 (local.rs).

mod local;
mod service;
mod tailnet;

/// What the app's requests to its own server say (serve's tests check it
/// gets past the owner and page checks).
#[cfg(test)]
pub use local::headers as admin_headers;

use local::Probe;
use serde::Serialize;
use serde_json::Value;
use service::{Plan, Service, DEFAULT_PORT};
use std::path::{Path, PathBuf};

/// The tailnet port, as docs/SERVE.md and serve-mac.sh use it.
pub const HTTPS_PORT: u16 = 7443;
/// How long a server just handed to launchd or systemd has to answer.
const START_WAIT: std::time::Duration = std::time::Duration::from_secs(20);

fn env(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// The ports, moved as serve-mac.sh's are (the sandbox keeps off the real
/// ones this way).
fn ports() -> (u16, u16) {
    let read = |k: &str, d: u16| env(k).and_then(|v| v.parse().ok()).unwrap_or(d);
    (
        read("OBSERVATORY_SERVE_PORT", DEFAULT_PORT),
        read("OBSERVATORY_HTTPS_PORT", HTTPS_PORT),
    )
}

/// Everything the pane shows, read fresh each time.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub port: u16,
    pub https_port: u16,
    /// "ok", "missing" (not installed), "loggedOut" (stopped, or needs a
    /// login), or "error".
    pub tailscale: &'static str,
    pub tailscale_note: Option<String>,
    pub dns: Option<String>,
    pub owner: Option<String>,
    pub service: Service,
    pub server: Option<Probe>,
    /// `host:port` that tailscale serve sends to the server.
    pub reachable: Option<String>,
    pub funnel: bool,
    /// What the tailnet port goes to instead, when it isn't this server.
    pub https_taken: Option<String>,
    /// The web build a start would serve; none, the iPhone app only.
    pub web: Option<String>,
    /// Where the iPhone app takes its updates from: pc.
    pub updates_from: Option<String>,
    /// Where the server's log is.
    pub log: String,
    /// The switch: a server the switch looks after, or one adopted.
    pub on: bool,
    /// The switch's server runs another binary or version than this app
    /// (serve-mac.sh's build, or the app before an update): turning it on,
    /// or the app starting, hands it to this app's own.
    pub stale: bool,
    /// Observatory Dev's binary runs it, and this is the released app, which
    /// leaves it be.
    pub left_to_dev: bool,
}

fn status_now() -> Status {
    let (port, https_port) = ports();
    let mut s = Status {
        port,
        https_port,
        service: service::state(port),
        ..Status::default()
    };
    let bin = tailnet::binary();
    let mut node = tailnet::Node::default();
    match &bin {
        None => s.tailscale = "missing",
        Some(b) => {
            match tailnet::run(b, &["status", "--json"]).and_then(|j| tailnet::parse_status(&j)) {
                Ok(n) if n.state == "Running" => {
                    s.tailscale = "ok";
                    node = n;
                }
                Ok(n) => {
                    s.tailscale = "loggedOut";
                    s.tailscale_note = Some(n.state);
                }
                Err(e) => {
                    s.tailscale = "error";
                    s.tailscale_note = Some(e);
                }
            }
        }
    }
    s.dns = node.dns.clone();
    s.owner = env("OBSERVATORY_OWNER").or(node.owner.clone());
    if let (Some(b), "ok") = (&bin, s.tailscale) {
        if let Ok(j) = tailnet::run(b, &["serve", "status", "--json"]) {
            let served = tailnet::parse_served(&j, port, https_port);
            s.reachable = served.host;
            s.funnel = served.funnel;
            s.https_taken = served.taken;
        }
    }
    let probe = local::probe(port, s.owner.as_deref().unwrap_or("unknown@tailnet"));
    // On: the switch's own server, or one already there that the phone
    // reaches. One that isn't on the tailnet is adopted by turning it on.
    s.on = (s.service.present && s.service.ours)
        || (matches!(probe, Probe::Observatory { .. }) && s.reachable.is_some());
    let release = !crate::app_dirs::DEV;
    s.stale =
        server_path().is_some_and(|exe| is_stale(&s.service, &probe, &exe, APP_VERSION, release));
    s.left_to_dev = release && s.service.ours && runs_dev(&s.service);
    s.server = Some(probe);
    s.web = web_build().map(|w| w.display().to_string());
    s.updates_from = env("OBSERVATORY_UPDATES_URL")
        .or_else(|| pc_dns(&node).map(|pc| format!("https://{pc}:{HTTPS_PORT}")));
    s.log = match s.service.kind {
        "launchd" => "~/Library/Logs/observatory-serve.log".into(),
        "systemd" => format!("journalctl --user -u {}", s.service.name),
        _ => String::new(),
    };
    s
}

/// pc's DNS name: another machine, or this one when this is pc.
fn pc_dns(node: &tailnet::Node) -> Option<String> {
    node.pc.clone().or_else(|| {
        node.dns
            .clone()
            .filter(|d| d.split('.').next() == Some("pc"))
    })
}

/// What turning the switch on does, from what's there now.
#[derive(Debug, PartialEq)]
pub struct OnSteps {
    /// Hand a new server to launchd or systemd (else one is adopted).
    pub install: bool,
    /// Add `tailscale serve` at the tailnet port.
    pub serve: bool,
    /// Why it can't be put on the tailnet, though it may run.
    pub serve_problem: Option<String>,
}

pub fn plan_on(s: &Status) -> Result<OnSteps, String> {
    match s.tailscale {
        "missing" => {
            return Err("Tailscale isn't installed. Install it and log in, then try again.".into())
        }
        "loggedOut" => {
            return Err("Tailscale isn't connected. Log in to Tailscale, then try again.".into())
        }
        "error" => {
            return Err(format!(
                "Tailscale isn't answering: {}",
                s.tailscale_note.as_deref().unwrap_or("no reason given")
            ))
        }
        _ => {}
    }
    if s.owner.is_none() {
        return Err("Tailscale doesn't say who owns this machine.".into());
    }
    let install = match &s.server {
        Some(Probe::Observatory { .. }) => s.stale,
        Some(Probe::Free) | None => {
            if s.service.present && !s.service.ours {
                return Err(format!(
                    "{} is set up by hand here; start it with `systemctl --user start {}`.",
                    s.service.name, s.service.name
                ));
            }
            true
        }
        Some(Probe::OtherOwner { .. }) => {
            return Err(format!(
                "Port {} has an Observatory server for another tailnet login. Stop it first.",
                s.port
            ))
        }
        Some(Probe::Taken) => {
            return Err(format!(
                "Port {} is in use by another program. Free it, or set OBSERVATORY_SERVE_PORT for the app.",
                s.port
            ))
        }
    };
    let (serve, serve_problem) = match (&s.reachable, &s.https_taken) {
        (Some(_), _) => (false, None),
        (None, Some(other)) => (
            false,
            Some(format!(
                "The tailnet's port {} already goes to {other}, so the phone can't reach this server there.",
                s.https_port
            )),
        ),
        (None, None) => (true, None),
    };
    Ok(OnSteps {
        install,
        serve,
        serve_problem,
    })
}

/// What turning it off does.
#[derive(Debug, PartialEq)]
pub struct OffSteps {
    pub uninstall: bool,
    /// The tailnet port to take off `tailscale serve`.
    pub serve_off: Option<u16>,
    /// A hand-written unit runs it: where to stop it instead.
    pub elsewhere: Option<String>,
}

pub fn plan_off(s: &Status, only_ours: bool) -> OffSteps {
    let ours = s.service.present && s.service.ours;
    // A server run by hand in a terminal only comes off the tailnet; one a
    // hand-written unit runs isn't touched at all.
    let elsewhere = (s.service.present && !s.service.ours).then(|| {
        format!(
            "{} was set up by hand; stop it with `systemctl --user disable --now {}`.",
            s.service.name, s.service.name
        )
    });
    OffSteps {
        uninstall: ours,
        serve_off: s
            .reachable
            .as_deref()
            .filter(|_| only_ours && elsewhere.is_none())
            .map(tailnet::https_port_of),
        elsewhere,
    }
}

/// The web build a new server serves (service.rs's `web_dir`).
fn web_build() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.to_path_buf();
    let mut candidates = vec![dir.join("../Resources/dist-web"), dir.join("dist-web")];
    if service::needs_copy(&exe, cfg!(debug_assertions)) {
        candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist-web"));
    }
    if let Ok(data) = crate::app_dirs::data_dir() {
        candidates.push(data.join("serve/web"));
    }
    if let Some(home) = std::env::var_os("HOME") {
        candidates
            .push(PathBuf::from(home).join("Library/Application Support/Observatory/serve/web"));
    }
    service::web_dir(&candidates).and_then(|w| w.canonicalize().ok())
}

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// The service runs Observatory Dev's binary (scripts/dev-app.sh's app).
pub fn runs_dev(service: &Service) -> bool {
    service
        .program
        .as_deref()
        .is_some_and(|p| p.contains("/Observatory Dev.app/"))
}

/// Whether the switch's server should be handed to this app's binary: it's
/// one the switch looks after (never pc's hand-written unit), it answers,
/// and it runs another binary or an older or newer version than this app.
/// The released app (`release`) leaves one that runs Observatory Dev's be.
pub fn is_stale(
    service: &Service,
    probe: &Probe,
    exe: &Path,
    version: &str,
    release: bool,
) -> bool {
    let Probe::Observatory {
        version: running, ..
    } = probe
    else {
        return false;
    };
    let ours = service.present && service.ours;
    let other_binary = service.program.as_deref() != Some(&*exe.to_string_lossy());
    ours && !(release && runs_dev(service)) && (running != version || other_binary)
}

/// Where the service's binary is: this one, or the copy of a cargo build.
fn server_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    if !service::needs_copy(&exe, cfg!(debug_assertions)) {
        return Some(exe);
    }
    Some(crate::app_dirs::data_dir().ok()?.join("serve/observatory"))
}

/// The binary the service runs: this one, or a copy of a cargo build that
/// the next build won't pull from under it.
fn server_binary() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    if !service::needs_copy(&exe, cfg!(debug_assertions)) {
        return Ok(exe);
    }
    let dir = crate::app_dirs::data_dir()?.join("serve");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let to = dir.join("observatory");
    let tmp = dir.join("observatory.tmp");
    std::fs::copy(&exe, &tmp).map_err(|e| format!("Couldn't copy the server: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755));
    }
    // A rename, so a copy that's running keeps its file.
    std::fs::rename(&tmp, &to).map_err(|e| e.to_string())?;
    Ok(to)
}

/// What this machine is called to the phone: the name set in Settings ›
/// Machines, else as serve-mac.sh calls a Mac, "mac", so the phone and pc
/// still know it; elsewhere its short host name.
fn machine_name() -> String {
    env("OBSERVATORY_NAME")
        .or_else(crate::serve::machines::name_pref)
        .unwrap_or_else(|| {
            if cfg!(target_os = "macos") {
                "mac".into()
            } else {
                crate::serve::machines::here_default()
            }
        })
}

pub fn plan_for(s: &Status, node_pc: Option<String>, exe: PathBuf) -> Plan {
    let pc_url = env("OBSERVATORY_PC_URL").or(node_pc
        .as_ref()
        .map(|pc| format!("https://{pc}:{HTTPS_PORT}")));
    let self_is_pc = s.dns.as_deref().and_then(|d| d.split('.').next()) == Some("pc");
    let whisper_host = node_pc.or_else(|| s.dns.clone().filter(|_| self_is_pc));
    Plan {
        exe,
        port: s.port,
        web: s.web.as_ref().map(PathBuf::from),
        owner: s.owner.clone().unwrap_or_default(),
        name: machine_name(),
        peer: pc_url.filter(|_| !self_is_pc).map(|u| format!("pc={u}")),
        whisper: env("OBSERVATORY_WHISPER_URL")
            .or(whisper_host.map(|h| format!("https://{h}:9000"))),
        updates: env("OBSERVATORY_UPDATES_DIR").map(PathBuf::from),
    }
}

/// Waits for this app's own server: the old one may still answer for a
/// moment after launchd or systemd is told to swap it.
fn wait_for_server(port: u16, owner: &str) -> bool {
    let until = std::time::Instant::now() + START_WAIT;
    while std::time::Instant::now() < until {
        if matches!(local::probe(port, owner), Probe::Observatory { version, .. } if version == APP_VERSION)
        {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
    }
    false
}

fn turn_on() -> Result<(), String> {
    let s = status_now();
    let steps = plan_on(&s)?;
    let owner = s.owner.clone().unwrap_or_default();
    if steps.install {
        let node_pc = tailnet::binary()
            .and_then(|b| tailnet::run(&b, &["status", "--json"]).ok())
            .and_then(|j| tailnet::parse_status(&j).ok())
            .and_then(|n| n.pc);
        let plan = plan_for(&s, node_pc, server_binary()?);
        let mut argv = vec![plan.exe.display().to_string()];
        argv.extend(service::args(&plan));
        let env = service::env_for(|k| std::env::var(k).ok(), crate::router::login_path());
        service::install(s.port, &argv, &env)?;
        if !wait_for_server(s.port, &owner) {
            return Err(format!(
                "The server didn't start. Its log: {}",
                status_now().log
            ));
        }
    }
    if steps.serve {
        let bin = tailnet::binary().ok_or("Tailscale isn't installed.")?;
        tailnet::serve_on(&bin, s.https_port, s.port)
            .map_err(|e| format!("It runs, but tailscale serve refused: {e}"))?;
    }
    steps.serve_problem.map_or(Ok(()), Err)
}

/// At the app's start: a server the switch looks after that runs another
/// build (serve-mac.sh's, the other app's, or this app's before an update
/// replaced it) is handed to this app's binary, so the phone and pc reach
/// the same version as the window. The released app and Observatory Dev
/// only, and the released app not from Dev (`is_stale`): a debug build
/// leaves the real one be.
pub fn take_over_on_start() {
    if cfg!(debug_assertions) {
        return;
    }
    std::thread::spawn(|| {
        let s = status_now();
        if s.on && s.stale {
            if let Err(e) = turn_on() {
                eprintln!("observatory: couldn't update the phone's server: {e}");
            }
        }
    });
}

fn turn_off() -> Result<(), String> {
    let s = status_now();
    let only_ours = tailnet::binary()
        .and_then(|b| tailnet::run(&b, &["serve", "status", "--json"]).ok())
        .map(|j| tailnet::parse_served(&j, s.port, s.https_port).only_ours)
        .unwrap_or(false);
    let steps = plan_off(&s, only_ours);
    if let Some(why) = steps.elsewhere {
        return Err(why);
    }
    if steps.uninstall {
        service::uninstall(s.port)?;
    }
    if let (Some(p), Some(bin)) = (steps.serve_off, tailnet::binary()) {
        tailnet::serve_off(&bin, p).map_err(|e| format!("Stopped, but tailscale serve: {e}"))?;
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

#[tauri::command]
pub async fn phone_serve_status() -> Result<Status, String> {
    blocking(|| Ok(status_now())).await
}

/// The switch. Answers the status after, or what went wrong.
#[tauri::command]
pub async fn phone_serve_set(on: bool) -> Result<Status, String> {
    blocking(move || {
        if on {
            turn_on()?
        } else {
            turn_off()?
        }
        Ok(status_now())
    })
    .await
}

/// The server's address and owner, for its pairing routes.
fn admin() -> Result<(u16, String, Option<String>), String> {
    let s = status_now();
    if !matches!(s.server, Some(Probe::Observatory { .. })) {
        return Err("The phone's server isn't running. Turn it on above.".into());
    }
    let owner = s
        .owner
        .ok_or("Tailscale doesn't say who owns this machine.")?;
    Ok((s.port, owner, s.reachable))
}

/// A one-time code for a phone, and its `observatory://pair` link (S55).
#[tauri::command]
pub async fn phone_pair_offer() -> Result<Value, String> {
    blocking(|| {
        let (port, owner, host) = admin()?;
        let host = host.ok_or("It isn't on the tailnet yet, so a phone can't reach it.")?;
        local::json(port, "POST", "/pair/offer", &owner, Some(&host))
    })
    .await
}

#[tauri::command]
pub async fn phone_devices() -> Result<Value, String> {
    blocking(|| {
        let (port, owner, _) = admin()?;
        local::json(port, "GET", "/pair/devices", &owner, None)
    })
    .await
}

#[tauri::command]
pub async fn phone_revoke(id: String) -> Result<(), String> {
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("That isn't a device id.".into());
    }
    blocking(move || {
        let (port, owner, _) = admin()?;
        local::json(port, "DELETE", &format!("/pair/devices/{id}"), &owner, None).map(|_| ())
    })
    .await
}

#[cfg(test)]
mod takeover_tests;
#[cfg(test)]
mod tests;
