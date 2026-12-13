//! Settings › Machines › This Mac (S74): the flags the server gets, what
//! tailscale says, adopting a server that's already there, and the service
//! that keeps it up.

use super::local::{self, Answer, Probe};
use super::service::{self, Plan, Service};
use super::tailnet;
use super::*;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

// ---- The flags ----

#[test]
fn the_server_gets_serve_mac_shs_flags() {
    let plan = Plan {
        exe: PathBuf::from("/Applications/Observatory.app/Contents/MacOS/observatory"),
        port: 7420,
        web: Some(PathBuf::from("/srv/web")),
        owner: "me@example.com".into(),
        name: "mac".into(),
        peer: Some("pc=https://pc.example.ts.net:7443".into()),
        whisper: Some("https://pc.example.ts.net:9000".into()),
        updates: None,
    };
    assert_eq!(
        service::args(&plan),
        s(&[
            "serve",
            "--port",
            "7420",
            "--web",
            "/srv/web",
            "--owner",
            "me@example.com",
            "--name",
            "mac",
            "--peer",
            "pc=https://pc.example.ts.net:7443",
            "--whisper",
            "https://pc.example.ts.net:9000",
        ])
    );
    // No web build: the iPhone app only. Updates when they're asked for.
    let bare = Plan {
        web: None,
        peer: None,
        whisper: None,
        updates: Some(PathBuf::from("/data/updates")),
        ..plan
    };
    let a = service::args(&bare);
    assert!(a.contains(&"--no-web".to_string()));
    assert!(!a.contains(&"--web".to_string()) && !a.contains(&"--peer".to_string()));
    assert_eq!(a[a.len() - 2..], s(&["--updates", "/data/updates"]));
}

fn status_with(dns: &str) -> Status {
    Status {
        port: 7420,
        https_port: 7443,
        tailscale: "ok",
        dns: Some(dns.into()),
        owner: Some("me@example.com".into()),
        ..Status::default()
    }
}

#[test]
fn pc_is_the_peer_and_the_whisper_unless_this_is_pc() {
    let mac = plan_for(
        &status_with("mac.example.ts.net"),
        Some("pc.example.ts.net".into()),
        PathBuf::from("/x/observatory"),
    );
    assert_eq!(
        mac.peer.as_deref(),
        Some("pc=https://pc.example.ts.net:7443")
    );
    assert_eq!(
        mac.whisper.as_deref(),
        Some("https://pc.example.ts.net:9000")
    );
    assert_eq!(mac.owner, "me@example.com");
    // On pc itself: no peer pointing at itself, its own Whisper.
    let pc = plan_for(
        &status_with("pc.example.ts.net"),
        None,
        PathBuf::from("/x/observatory"),
    );
    assert_eq!(pc.peer, None);
    assert_eq!(
        pc.whisper.as_deref(),
        Some("https://pc.example.ts.net:9000")
    );
    // No pc on the tailnet: neither.
    let alone = plan_for(
        &status_with("air.example.ts.net"),
        None,
        PathBuf::from("/x"),
    );
    assert_eq!((alone.peer, alone.whisper), (None, None));
}

#[test]
fn the_service_keeps_only_what_the_server_needs_from_the_apps_environment() {
    let env = service::env_for(
        |k| match k {
            "NEBULA_RUNTIME_DIR" => Some("/tmp/sandbox".into()),
            "XDG_CONFIG_HOME" => Some("/s/home/.config".into()),
            "CODEX_HOME" => Some(String::new()),
            "AWS_SECRET_ACCESS_KEY" => Some("nope".into()),
            _ => None,
        },
        "/opt/homebrew/bin:/usr/bin",
    );
    assert_eq!(
        env,
        vec![
            ("PATH".to_string(), "/opt/homebrew/bin:/usr/bin".to_string()),
            ("NEBULA_RUNTIME_DIR".into(), "/tmp/sandbox".into()),
            ("XDG_CONFIG_HOME".into(), "/s/home/.config".into()),
        ]
    );
}

#[test]
fn a_cargo_build_runs_from_a_copy_an_installed_app_from_itself() {
    let app = PathBuf::from("/Applications/Observatory.app/Contents/MacOS/observatory");
    assert!(!service::needs_copy(&app, false));
    assert!(service::needs_copy(&app, true));
    assert!(service::needs_copy(
        &PathBuf::from("/work/obs/src-tauri/target/release/observatory"),
        false
    ));
    assert!(service::needs_copy(
        &PathBuf::from("/data/tmp/obs-target/debug/observatory"),
        false
    ));
    assert!(!service::needs_copy(
        &PathBuf::from("/usr/bin/observatory"),
        false
    ));
}

#[test]
fn the_first_web_build_with_an_index_is_served() {
    let root = std::env::temp_dir().join(format!("obs-s74-web-{}", std::process::id()));
    let (a, b) = (root.join("a"), root.join("b"));
    std::fs::create_dir_all(&a).unwrap();
    std::fs::create_dir_all(&b).unwrap();
    std::fs::write(b.join("index.html"), "<!doctype html>").unwrap();
    assert_eq!(service::web_dir(&[a.clone(), b.clone()]), Some(b.clone()));
    assert_eq!(service::web_dir(&[a]), None);
    let _ = std::fs::remove_dir_all(root);
}

// ---- The service that keeps it up ----

#[test]
fn the_launch_agent_restarts_it_and_starts_it_at_login() {
    let argv = s(&["/x/observatory", "serve", "--owner", "a&b@example.com"]);
    let env = vec![("PATH".to_string(), "/usr/bin".to_string())];
    let p = service::plist(
        &service::label(7420),
        &argv,
        &env,
        &PathBuf::from("/Users/me/Library/Logs/observatory-serve.log"),
    );
    assert!(p.contains("<key>Label</key><string>dev.bazil.observatory.serve</string>"));
    assert!(p.contains("<key>KeepAlive</key><true/>"));
    assert!(p.contains("<key>RunAtLoad</key><true/>"));
    assert!(p.contains("<string>serve</string>"));
    assert!(
        p.contains("<string>a&amp;b@example.com</string>"),
        "escaped"
    );
    assert!(p.contains("<key>PATH</key><string>/usr/bin</string>"));
    assert!(p.contains(service::MARKER));
    assert!(p.contains("observatory-serve.log"));
}

#[test]
fn the_systemd_unit_restarts_it_always_and_quotes_its_words() {
    let argv = s(&[
        "/home/me/my apps/observatory",
        "serve",
        "--name",
        "50%$off\"x",
    ]);
    let env = vec![("XDG_CONFIG_HOME".to_string(), "/s/.config".to_string())];
    let u = service::unit(&argv, &env);
    assert!(u.starts_with(&format!("# {}", service::MARKER)));
    assert!(u.contains(
        "ExecStart=\"/home/me/my apps/observatory\" \"serve\" \"--name\" \"50%%$$off\\\"x\"\n"
    ));
    assert!(u.contains("Environment=\"XDG_CONFIG_HOME=/s/.config\"\n"));
    assert!(u.contains("Restart=always\n"));
    assert!(u.contains("WantedBy=default.target\n"));
}

#[test]
fn another_port_gets_its_own_service_so_the_sandbox_never_meets_the_real_one() {
    assert_eq!(service::label(7420), "dev.bazil.observatory.serve");
    assert_eq!(service::unit_name(7420), "observatory-serve.service");
    assert_eq!(service::label(7482), "dev.bazil.observatory.serve-7482");
    assert_eq!(service::unit_name(7482), "observatory-serve-7482.service");
}

#[test]
fn systemctl_show_is_read_by_key() {
    let show = "LoadState=loaded\nActiveState=active\nFragmentPath=/home/me/.config/systemd/user/observatory-serve.service\n";
    assert_eq!(service::show_value(show, "LoadState"), "loaded");
    assert_eq!(service::show_value(show, "ActiveState"), "active");
    assert_eq!(
        service::show_value(show, "FragmentPath"),
        "/home/me/.config/systemd/user/observatory-serve.service"
    );
    assert_eq!(service::show_value(show, "Missing"), "");
}

// ---- What tailscale says ----

const STATUS: &str = r#"{
    "BackendState": "Running",
    "Self": { "HostName": "Bazil's MacBook Pro", "DNSName": "bazils-macbook-pro.tail1234.ts.net.", "UserID": 7 },
    "User": { "7": { "LoginName": "me@example.com" } },
    "Peer": {
        "k1": { "HostName": "localhost", "DNSName": "iphone.tail1234.ts.net." },
        "k2": { "HostName": "pc", "DNSName": "pc.tail1234.ts.net." }
    }
}"#;

#[test]
fn tailscale_status_gives_this_machine_its_owner_and_pc() {
    let n = tailnet::parse_status(STATUS).unwrap();
    assert_eq!(n.state, "Running");
    assert_eq!(n.dns.as_deref(), Some("bazils-macbook-pro.tail1234.ts.net"));
    assert_eq!(n.owner.as_deref(), Some("me@example.com"));
    assert_eq!(n.pc.as_deref(), Some("pc.tail1234.ts.net"));
    // On pc, pc isn't a peer of itself.
    let on_pc = STATUS
        .replace("bazils-macbook-pro.", "pc.")
        .replace("\"HostName\": \"pc\"", "\"HostName\": \"studio\"")
        .replace(
            "\"DNSName\": \"pc.tail1234.ts.net.\" }",
            "\"DNSName\": \"studio.tail1234.ts.net.\" }",
        );
    let n = tailnet::parse_status(&on_pc).unwrap();
    assert_eq!(n.pc, None);
    assert_eq!(n.dns.as_deref(), Some("pc.tail1234.ts.net"));
    // Logged out: the state says so.
    let out = tailnet::parse_status(r#"{"BackendState": "NeedsLogin", "Self": null}"#).unwrap();
    assert_eq!(
        (out.state.as_str(), out.dns, out.owner),
        ("NeedsLogin", None, None)
    );
    assert!(tailnet::parse_status("not json").is_err());
}

#[test]
fn tailscale_serve_status_says_where_the_server_is_on_the_tailnet() {
    let served = r#"{
        "TCP": { "7443": { "HTTPS": true }, "8443": { "HTTPS": true }, "9443": { "TCPForward": "127.0.0.1:22" } },
        "Web": {
            "mac.tail1234.ts.net:7443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:7420" } } },
            "mac.tail1234.ts.net:8443": { "Handlers": {
                "/": { "Proxy": "http://127.0.0.1:3000" }, "/api": { "Proxy": "http://127.0.0.1:7421" }
            } }
        },
        "AllowFunnel": { "mac.tail1234.ts.net:8443": true }
    }"#;
    let ours = tailnet::parse_served(served, 7420, 7443);
    assert_eq!(ours.host.as_deref(), Some("mac.tail1234.ts.net:7443"));
    assert!(ours.only_ours && !ours.funnel);
    assert_eq!(ours.taken, None);
    // 8443 goes elsewhere; a raw TCP forward takes 9443.
    let other = tailnet::parse_served(served, 7999, 8443);
    assert_eq!(other.host, None);
    assert_eq!(other.taken.as_deref(), Some("http://127.0.0.1:3000"));
    assert_eq!(
        tailnet::parse_served(served, 7999, 9443).taken.as_deref(),
        Some("something else")
    );
    assert_eq!(tailnet::parse_served(served, 7999, 7998).taken, None);
    // Funnel on our address is noticed, and a shared address isn't only ours.
    let funnel = served.replace(
        "\"mac.tail1234.ts.net:8443\": true",
        "\"mac.tail1234.ts.net:7443\": true",
    );
    assert!(tailnet::parse_served(&funnel, 7420, 7443).funnel);
    let shared = served.replace("http://127.0.0.1:3000", "http://127.0.0.1:7421");
    let s = tailnet::parse_served(&shared, 7421, 8443);
    assert_eq!(s.host.as_deref(), Some("mac.tail1234.ts.net:8443"));
    assert!(!s.only_ours);
    assert_eq!(tailnet::https_port_of("mac.tail1234.ts.net:7443"), 7443);
    // Linux without an operator: what to run, not tailscale's sudo line.
    let denied = tailnet::explain("sending serve config: Access denied: serve config denied Use 'sudo tailscale serve …'. To not require root, use 'sudo tailscale set --operator=$USER' once.".into());
    assert!(
        denied.starts_with("Tailscale won't let this user"),
        "{denied}"
    );
    assert_eq!(tailnet::explain("other".into()), "other");
    assert_eq!(tailnet::https_port_of("mac.tail1234.ts.net"), 443);
}

// ---- The server on the port ----

/// A one-request server on a free port: answers `reply`, and hands back
/// what was asked.
fn fake(reply: &'static str) -> (u16, std::thread::JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let t = std::thread::spawn(move || {
        let (mut conn, _) = listener.accept().unwrap();
        let mut reader = BufReader::new(conn.try_clone().unwrap());
        let mut asked = String::new();
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                break;
            }
            asked.push_str(&line);
        }
        conn.write_all(reply.as_bytes()).unwrap();
        asked
    });
    (port, t)
}

#[test]
fn an_observatory_on_the_port_is_adopted_and_anything_else_is_not() {
    let (port, asked) = fake(
        "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 52\r\n\r\n{\"app\":\"observatory\",\"name\":\"mac\",\"version\":\"0.21\"}",
    );
    assert_eq!(
        local::probe(port, "me@example.com"),
        Probe::Observatory {
            name: "mac".into(),
            version: "0.21".into()
        }
    );
    let asked = asked.join().unwrap();
    assert!(asked.starts_with("GET /hello HTTP/1.1\r\n"));
    assert!(asked.contains("Tailscale-User-Login: me@example.com\r\n"));
    assert!(asked.contains(&format!("Origin: http://127.0.0.1:{port}\r\n")));

    let (port, _) = fake("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi");
    assert_eq!(local::probe(port, "me@example.com"), Probe::Taken);
    let (port, _) = fake(
        "HTTP/1.1 403 Forbidden\r\nContent-Length: 47\r\n\r\nyou@example.com isn't this Observatory's owner.",
    );
    assert!(matches!(
        local::probe(port, "me@example.com"),
        Probe::OtherOwner { .. }
    ));
    // Nothing listening.
    let free = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    assert_eq!(local::probe(free, "me@example.com"), Probe::Free);
}

#[test]
fn the_pairing_routes_are_asked_with_the_tailnet_address_and_answer_in_the_servers_words() {
    let (port, asked) = fake(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\n{\"code\":1\r\n1\r\n}\r\n0\r\n\r\n",
    );
    let got = local::json(
        port,
        "POST",
        "/pair/offer",
        "me@example.com",
        Some("mac.ts.net:7443"),
    )
    .unwrap();
    assert_eq!(got["code"], 1);
    assert!(asked
        .join()
        .unwrap()
        .contains("X-Forwarded-Host: mac.ts.net:7443\r\n"));
    let (port, _) = fake(
        "HTTP/1.1 404 Not Found\r\nContent-Length: 33\r\n\r\n\"No paired device with that id.\"",
    );
    assert_eq!(
        local::json(port, "DELETE", "/pair/devices/x", "me@example.com", None).unwrap_err(),
        "No paired device with that id."
    );
    // A line break from tailscale's output never reaches the request.
    assert!(local::request(port, "GET", "/hello", "me@example.com\r\nX: y", None).is_err());
    assert_eq!(local::parse_answer("junk"), None);
    assert_eq!(
        local::read_probe(&Answer::Http(500, String::new())),
        Probe::Taken
    );
}

// ---- Adopting what's there ----

fn ours(present: bool, ours: bool) -> Service {
    Service {
        kind: "systemd",
        name: "observatory-serve.service".into(),
        present,
        ours,
        by_script: false,
        active: present,
        program: None,
    }
}

#[test]
fn turning_it_on_adopts_a_server_already_there_rather_than_starting_another() {
    let running = Some(Probe::Observatory {
        name: "mac".into(),
        version: "0.21.0".into(),
    });
    // serve-mac.sh's server, already on the tailnet: nothing to do.
    let mut st = Status {
        server: running.clone(),
        reachable: Some("mac.ts.net:7443".into()),
        service: Service {
            kind: "launchd",
            by_script: true,
            ..ours(true, true)
        },
        ..status_with("mac.ts.net")
    };
    assert_eq!(
        plan_on(&st).unwrap(),
        OnSteps {
            install: false,
            serve: false,
            serve_problem: None
        }
    );
    // Running but not on the tailnet: only tailscale serve.
    st.reachable = None;
    let p = plan_on(&st).unwrap();
    assert!(p.serve && !p.install);
    // Nothing there: start one, and put it on the tailnet.
    st.server = Some(Probe::Free);
    st.service = ours(false, false);
    assert!(plan_on(&st).unwrap().install);
    // 7443 taken by something else: it runs, and says why the phone can't reach it.
    st.https_taken = Some("http://127.0.0.1:3000".into());
    let p = plan_on(&st).unwrap();
    assert!(p.install && !p.serve);
    assert!(p
        .serve_problem
        .unwrap()
        .contains("already goes to http://127.0.0.1:3000"));
}

#[test]
fn turning_it_on_says_whats_wrong_instead() {
    let mut st = status_with("mac.ts.net");
    st.server = Some(Probe::Taken);
    assert!(plan_on(&st).unwrap_err().contains("Port 7420 is in use"));
    st.server = Some(Probe::OtherOwner { said: "x".into() });
    assert!(plan_on(&st).unwrap_err().contains("another tailnet login"));
    st.server = Some(Probe::Free);
    st.service = ours(true, false);
    assert!(plan_on(&st).unwrap_err().contains("set up by hand"));
    for (state, says) in [
        ("missing", "isn't installed"),
        ("loggedOut", "isn't connected"),
        ("error", "isn't answering"),
    ] {
        st.tailscale = state;
        assert!(plan_on(&st).unwrap_err().contains(says), "{state}");
    }
}

#[test]
fn turning_it_off_stops_only_what_the_switch_looks_after() {
    let running = Some(Probe::Observatory {
        name: "mac".into(),
        version: "0.21.0".into(),
    });
    let mut st = Status {
        server: running,
        reachable: Some("mac.ts.net:7443".into()),
        service: ours(true, true),
        ..status_with("mac.ts.net")
    };
    assert_eq!(
        plan_off(&st, true),
        OffSteps {
            uninstall: true,
            serve_off: Some(7443),
            elsewhere: None
        }
    );
    // tailscale serve shares that address with something else: left as is.
    assert_eq!(plan_off(&st, false).serve_off, None);
    // pc's hand-written unit: never touched.
    st.service = ours(true, false);
    let off = plan_off(&st, true);
    assert!(!off.uninstall && off.serve_off.is_none());
    assert!(off.elsewhere.unwrap().contains("disable --now"));
    // A server started by hand in a terminal: taken off the tailnet, not killed.
    st.service = ours(false, false);
    assert_eq!(
        plan_off(&st, true),
        OffSteps {
            uninstall: false,
            serve_off: Some(7443),
            elsewhere: None
        }
    );
}

// ---- Handing an old server to this app ----

#[test]
fn the_binary_a_service_runs_is_read_back_from_what_was_written() {
    let argv = s(&[
        "/Users/me/Library/Application Support/Observatory/serve/observatory",
        "serve",
        "--port",
        "7420",
    ]);
    let env = vec![("PATH".to_string(), "/usr/bin".to_string())];
    let p = service::plist(
        "dev.bazil.observatory.serve",
        &argv,
        &env,
        Path::new("/tmp/log"),
    );
    assert_eq!(
        service::plist_program(&p).as_deref(),
        Some(argv[0].as_str())
    );
    let odd = s(&["/opt/a&b \"c\" 100%/observatory", "serve"]);
    assert_eq!(
        service::plist_program(&service::plist("x", &odd, &env, Path::new("/l"))).as_deref(),
        Some(odd[0].as_str())
    );
    assert_eq!(
        service::unit_program(&service::unit(&odd, &env)).as_deref(),
        Some(odd[0].as_str())
    );
    assert_eq!(
        service::unit_program("[Service]\nExecStart=/usr/bin/observatory serve\n").as_deref(),
        Some("/usr/bin/observatory")
    );
    assert_eq!(service::plist_program("<plist></plist>"), None);
}

#[test]
fn an_old_server_the_switch_looks_after_is_handed_to_this_app() {
    let app = Path::new("/Applications/Observatory.app/Contents/MacOS/observatory");
    let running = |v: &str| Probe::Observatory {
        name: "mac".into(),
        version: v.into(),
    };
    let script = Service {
        kind: "launchd",
        by_script: true,
        program: Some("/Users/me/Library/Application Support/Observatory/serve/observatory".into()),
        ..ours(true, true)
    };
    // serve-mac.sh's build, even at the same version: this app's takes over.
    assert!(is_stale(&script, &running("0.22.0"), app, "0.22.0"));
    // This app's binary after an update replaced it: still the old version running.
    let mine = Service {
        program: Some(app.display().to_string()),
        ..script.clone()
    };
    assert!(is_stale(&mine, &running("0.21.0"), app, "0.22.0"));
    // Already this app's, at this version: left running.
    assert!(!is_stale(&mine, &running("0.22.0"), app, "0.22.0"));
    // pc's hand-written unit, or a server run by hand: never touched.
    assert!(!is_stale(
        &ours(true, false),
        &running("0.1.0"),
        app,
        "0.22.0"
    ));
    assert!(!is_stale(
        &ours(false, false),
        &running("0.1.0"),
        app,
        "0.22.0"
    ));
    // Nothing answering: nothing to hand over (turning it on starts one).
    assert!(!is_stale(&script, &Probe::Free, app, "0.22.0"));

    let mut st = Status {
        server: Some(running("0.21.0")),
        reachable: Some("mac.ts.net:7443".into()),
        service: script,
        stale: true,
        ..status_with("mac.ts.net")
    };
    let p = plan_on(&st).unwrap();
    assert!(p.install && !p.serve, "{p:?}");
    st.stale = false;
    assert!(!plan_on(&st).unwrap().install);
}
