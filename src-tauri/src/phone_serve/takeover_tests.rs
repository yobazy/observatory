//! Handing an old server to this app: the binary a service runs, read back
//! from what was written, and when the switch swaps it for its own.

use super::local::Probe;
use super::service::{self, Service};
use super::tests::{ours, status_with};
use super::*;
use std::path::Path;

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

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
