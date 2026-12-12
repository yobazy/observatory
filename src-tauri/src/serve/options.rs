//! `observatory serve`'s flags (S40 onward), each with its environment
//! variable, and what it starts with.

use super::{apns, auth, machines, transcribe};
use std::path::PathBuf;

pub(super) const USAGE: &str =
    "Usage: observatory serve [--port N] [--web DIR | --no-web] [--owner LOGIN]
                          [--name NAME] [--peer NAME=URL]...
                          [--whisper URL] [--whisper-model MODEL]
                          [--apns-key P8 --apns-key-id ID --apns-team-id ID
                           [--apns-topic BUNDLE] [--apns-sandbox]]
                          [--updates DIR]

  --port   the port on 127.0.0.1 (OBSERVATORY_SERVE_PORT; default 7420)
  --web    the web build, dist-web/ (OBSERVATORY_WEB_DIR; default: the
           repo's dist-web beside this binary's target/ folder, or ./dist-web)
  --no-web  no web app: only the iPhone app connects (the desktop's
           Settings › Machines › This Mac, when its build has no web app)
  --owner  the tailnet login allowed in (OBSERVATORY_OWNER; default: this
           machine's owner, from `tailscale status --json`)
  --name   what the machine switch calls this machine (OBSERVATORY_NAME;
           default: the short host name)
  --peer   another machine's Observatory page, to switch to, such as
           mac=https://mac.example.ts.net:7443 (repeatable;
           OBSERVATORY_PEERS, comma-separated)
  --whisper  an OpenAI-compatible Whisper server, such as
           https://pc.example.ts.net:9000, for dictating replies
           (OBSERVATORY_WHISPER_URL; default: none, and no mic)
  --whisper-model  the model it uses (OBSERVATORY_WHISPER_MODEL; default
           deepdml/faster-whisper-large-v3-turbo-ct2)
  --apns-key  the .p8 key for Apple notifications to the paired app
           (OBSERVATORY_APNS_KEY; default: none, and no Apple notifications)
  --apns-key-id, --apns-team-id  its key id and team id
           (OBSERVATORY_APNS_KEY_ID, OBSERVATORY_APNS_TEAM_ID)
  --apns-topic  the app's bundle id (OBSERVATORY_APNS_TOPIC; default
           dev.bazil.observatory.mobile)
  --apns-sandbox  send to APNs' sandbox, for a development build of the app
           (OBSERVATORY_APNS_SANDBOX=1)
  --updates  the iPhone app's updates, as mobile/scripts/publish-update.sh
           writes them (OBSERVATORY_UPDATES_DIR; default: none)

Pair a phone with `observatory pair`. Reach it through `tailscale serve`; see docs/SERVE.md.";

pub(super) struct Options {
    pub(super) port: u16,
    /// None with `--no-web`.
    pub(super) web: Option<PathBuf>,
    pub(super) owner: String,
    pub(super) apns: Option<apns::Apns>,
    pub(super) updates: Option<PathBuf>,
}

/// The value after `--name`, else the environment's, else none.
pub(super) fn flag(args: &[String], name: &str, env: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1).cloned())
        .or_else(|| std::env::var(env).ok().filter(|v| !v.trim().is_empty()))
}

/// Where the web build is when none is given: dist-web/ at the root of the
/// repo whose `src-tauri/target/<profile>/` holds this binary, else in the
/// current folder.
fn default_web() -> PathBuf {
    let beside = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.ancestors().nth(4).map(|repo| repo.join("dist-web")));
    match beside {
        Some(dir) if dir.join("index.html").is_file() => dir,
        _ => PathBuf::from("dist-web"),
    }
}

pub(super) fn options(args: &[String]) -> Result<Options, String> {
    if args.iter().any(|a| a == "-h" || a == "--help") {
        return Err(String::new());
    }
    let port = match flag(args, "--port", "OBSERVATORY_SERVE_PORT") {
        Some(p) => p.parse().map_err(|_| format!("Not a port: {p}"))?,
        None => super::DEFAULT_PORT,
    };
    let web = if args.iter().any(|a| a == "--no-web") {
        None
    } else {
        let web = flag(args, "--web", "OBSERVATORY_WEB_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(default_web);
        if !web.join("index.html").is_file() {
            return Err(format!(
                "No web build in {} (run `npm run build:web`, pass --web, or --no-web).",
                web.display()
            ));
        }
        Some(web)
    };
    let owner = match flag(args, "--owner", "OBSERVATORY_OWNER") {
        Some(o) => o.trim().to_string(),
        None => auth::owner_from_tailscale()
            .map_err(|e| format!("{e}. Pass --owner with your tailnet login."))?,
    };
    machines::set(machines::Machines {
        here: flag(args, "--name", "OBSERVATORY_NAME").unwrap_or_else(machines::here_default),
        peers: machines::peers(args)?,
    });
    transcribe::set(transcribe::parse(
        flag(args, "--whisper", "OBSERVATORY_WHISPER_URL"),
        flag(args, "--whisper-model", "OBSERVATORY_WHISPER_MODEL"),
    )?);
    let apns = apns::parse(apns::Config {
        key: flag(args, "--apns-key", "OBSERVATORY_APNS_KEY"),
        key_id: flag(args, "--apns-key-id", "OBSERVATORY_APNS_KEY_ID"),
        team_id: flag(args, "--apns-team-id", "OBSERVATORY_APNS_TEAM_ID"),
        topic: flag(args, "--apns-topic", "OBSERVATORY_APNS_TOPIC"),
        sandbox: if args.iter().any(|a| a == "--apns-sandbox") {
            Some("1".into())
        } else {
            std::env::var("OBSERVATORY_APNS_SANDBOX").ok()
        },
    })?;
    Ok(Options {
        port,
        web,
        owner,
        apns,
        updates: flag(args, "--updates", "OBSERVATORY_UPDATES_DIR").map(PathBuf::from),
    })
}
