//! The phone app's updates, through the server's own `handle`, as expo-updates
//! on an iPhone asks for them.

use crate::serve::devices::Devices;
use crate::serve::pairing;
use crate::serve::{handle, App};
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;

const OWNER: &str = "me@example.com";
const LOGIN: (&str, &str) = ("tailscale-user-login", OWNER);
const RUNTIME_A: &str = "8a2506fba62b2495415deda710624aa87f3ffcc9";
const RUNTIME_B: &str = "afe586f87cc67c4f7a9ee0af11fa846ce7a3f66f";
/// What expo-updates on iOS sends with every manifest request.
const IPHONE: [(&str, &str); 3] = [
    ("expo-platform", "ios"),
    ("expo-protocol-version", "1"),
    (
        "accept",
        "multipart/mixed,application/expo+json,application/json",
    ),
];

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-updates-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// One published update, as publish-update.sh lays it out.
fn publish(root: &Path, runtime: &str, dir: &str, id: &str, created: &str, platform: &str) {
    let at = root.join(runtime).join(dir);
    std::fs::create_dir_all(at.join("_expo/static/js/ios")).unwrap();
    std::fs::create_dir_all(at.join("assets")).unwrap();
    std::fs::write(
        at.join("_expo/static/js/ios/entry-1.hbc"),
        format!("bundle {id}"),
    )
    .unwrap();
    std::fs::write(at.join("assets/5f1c"), b"\x89PNG icon").unwrap();
    let update = json!({
        "id": id,
        "createdAt": created,
        "runtimeVersion": runtime,
        "platform": platform,
        "launchAsset": {
            "path": "_expo/static/js/ios/entry-1.hbc",
            "hash": format!("hash-of-{id}"),
            "key": format!("key-of-{id}"),
            "contentType": "application/javascript",
        },
        "assets": [{
            "path": "assets/5f1c",
            "hash": "ZmFrZS1wbmc",
            "key": "5f1c",
            "contentType": "image/png",
            "fileExtension": ".png",
        }],
        "extra": { "expoClient": { "name": "Observatory" } },
    });
    std::fs::write(at.join("update.json"), update.to_string()).unwrap();
}

/// Two runtime versions: A has an older and a newer iOS update, an Android
/// one newer still, and a folder that isn't an update; B has one.
fn published(name: &str) -> PathBuf {
    let root = temp(name);
    let older = "11111111-1111-4111-8111-111111111111";
    let newer = "22222222-2222-4222-8222-222222222222";
    publish(
        &root,
        RUNTIME_A,
        "20261212T100000Z-11111111",
        older,
        "2026-12-12T10:00:00.000Z",
        "ios",
    );
    publish(
        &root,
        RUNTIME_A,
        "20261212T110000Z-22222222",
        newer,
        "2026-12-12T11:00:00.000Z",
        "ios",
    );
    let android = "44444444-4444-4444-8444-444444444444";
    publish(
        &root,
        RUNTIME_A,
        "20261212T123000Z-44444444",
        android,
        "2026-12-12T12:30:00.000Z",
        "android",
    );
    std::fs::create_dir_all(root.join(RUNTIME_A).join("half-written")).unwrap();
    std::fs::write(root.join(RUNTIME_A).join("half-written/update.json"), "{").unwrap();
    let b = "33333333-3333-4333-8333-333333333333";
    publish(
        &root,
        RUNTIME_B,
        "20261212T120000Z-33333333",
        b,
        "2026-12-12T12:00:00.000Z",
        "ios",
    );
    root
}

fn app(name: &str, updates: Option<PathBuf>) -> App {
    App {
        web: Arc::new(Some(PathBuf::from("/nonexistent"))),
        owner: Arc::new(OWNER.into()),
        push: None,
        devices: Arc::new(Devices::open(&temp(&format!("{name}-devices")))),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: updates.map(Arc::new),
        metrics: Arc::new(temp(&format!("{name}-metrics"))),
        n8n: crate::n8n::global(),
    }
}

struct Got {
    status: StatusCode,
    headers: axum::http::HeaderMap,
    body: Vec<u8>,
}

async fn get(app: &App, uri: &str, headers: &[(&str, &str)]) -> Got {
    let mut req = Request::builder().method("GET").uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let res = handle(State(app.clone()), req.body(Body::empty()).unwrap()).await;
    let status = res.status();
    let headers = res.headers().clone();
    let body = axum::body::to_bytes(res.into_body(), 1 << 20)
        .await
        .unwrap()
        .to_vec();
    Got {
        status,
        headers,
        body,
    }
}

fn manifest_request(runtime: &str) -> Vec<(&str, &str)> {
    let mut h = vec![LOGIN, ("expo-runtime-version", runtime)];
    h.extend(IPHONE);
    h
}

fn header<'a>(got: &'a Got, name: &str) -> &'a str {
    got.headers
        .get(name)
        .map(|v| v.to_str().unwrap())
        .unwrap_or("")
}

/// The parts of a multipart/mixed body: each one's headers and body.
fn parts(got: &Got) -> Vec<(String, String)> {
    let boundary = header(got, "content-type")
        .split_once("boundary=")
        .unwrap()
        .1
        .to_string();
    let body = String::from_utf8(got.body.clone()).unwrap();
    let (inner, end) = body.rsplit_once(&format!("--{boundary}--")).unwrap();
    assert_eq!(end, "\r\n");
    inner
        .split(&format!("--{boundary}\r\n"))
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (head, body) = p.split_once("\r\n\r\n").unwrap();
            (
                head.to_string(),
                body.strip_suffix("\r\n").unwrap().to_string(),
            )
        })
        .collect()
}

#[tokio::test]
async fn an_iphone_gets_the_newest_update_for_its_runtime_version_as_multipart() {
    let root = published("newest");
    let app = app("newest", Some(root.clone()));
    let got = get(&app, "/updates/manifest", &manifest_request(RUNTIME_A)).await;
    assert_eq!(got.status, StatusCode::OK);
    assert_eq!(header(&got, "expo-protocol-version"), "1");
    assert_eq!(header(&got, "expo-sfv-version"), "0");
    assert_eq!(header(&got, "cache-control"), "private, max-age=0");
    assert_eq!(
        header(&got, "content-type"),
        "multipart/mixed; boundary=observatory-update-22222222-2222-4222-8222-222222222222"
    );
    let first = parts(&got);
    assert_eq!(first.len(), 2);
    assert_eq!(
        first[0].0,
        "content-disposition: form-data; name=\"manifest\"\r\ncontent-type: application/json; charset=utf-8"
    );
    let manifest: Value = serde_json::from_str(&first[0].1).unwrap();
    let base = format!("/updates/assets/{RUNTIME_A}/20261212T110000Z-22222222");
    assert_eq!(
        manifest,
        json!({
            "id": "22222222-2222-4222-8222-222222222222",
            "createdAt": "2026-12-12T11:00:00.000Z",
            "runtimeVersion": RUNTIME_A,
            "launchAsset": {
                "hash": "hash-of-22222222-2222-4222-8222-222222222222",
                "key": "key-of-22222222-2222-4222-8222-222222222222",
                "contentType": "application/javascript",
                "url": format!("{base}/_expo/static/js/ios/entry-1.hbc"),
            },
            "assets": [{
                "hash": "ZmFrZS1wbmc",
                "key": "5f1c",
                "contentType": "image/png",
                "fileExtension": ".png",
                "url": format!("{base}/assets/5f1c"),
            }],
            "metadata": {},
            "extra": { "expoClient": { "name": "Observatory" } },
        })
    );
    assert_eq!(
        first[1].0,
        "content-disposition: form-data; name=\"extensions\"\r\ncontent-type: application/json"
    );
    assert_eq!(first[1].1, r#"{"assetRequestHeaders":{}}"#);

    // Another runtime version gets its own; Android gets Android's.
    let got = get(&app, "/updates/manifest", &manifest_request(RUNTIME_B)).await;
    let manifest: Value = serde_json::from_str(&parts(&got)[0].1).unwrap();
    assert_eq!(manifest["id"], "33333333-3333-4333-8333-333333333333");
    let mut android = manifest_request(RUNTIME_A);
    android[2] = ("expo-platform", "android");
    let got = get(&app, "/updates/manifest", &android).await;
    let manifest: Value = serde_json::from_str(&parts(&got)[0].1).unwrap();
    assert_eq!(manifest["id"], "44444444-4444-4444-8444-444444444444");
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn a_build_no_update_fits_gets_204_or_404_by_protocol() {
    let root = published("none");
    let app = app("none", Some(root.clone()));
    let other = "0000000000000000000000000000000000000000";
    let got = get(&app, "/updates/manifest", &manifest_request(other)).await;
    assert_eq!(got.status, StatusCode::NO_CONTENT);
    assert_eq!(header(&got, "expo-protocol-version"), "1");
    assert!(got.body.is_empty());
    // Protocol 0 has no "nothing new": it's a 404.
    let mut zero = manifest_request(other);
    zero.retain(|(k, _)| *k != "expo-protocol-version");
    assert_eq!(
        get(&app, "/updates/manifest", &zero).await.status,
        StatusCode::NOT_FOUND
    );
    // No updates folder yet (nothing published): the same 204.
    let empty = app_with_missing_folder("none-missing");
    let got = get(&empty, "/updates/manifest", &manifest_request(RUNTIME_A)).await;
    assert_eq!(got.status, StatusCode::NO_CONTENT);
    std::fs::remove_dir_all(root).unwrap();
}

fn app_with_missing_folder(name: &str) -> App {
    app(name, Some(temp(name).join("not-yet")))
}

#[tokio::test]
async fn a_manifest_request_must_say_its_platform_runtime_and_protocol() {
    let root = published("asks");
    let app = app("asks", Some(root.clone()));
    let with = |change: (&'static str, &'static str)| {
        let mut h = manifest_request(RUNTIME_A);
        h.retain(|(k, _)| *k != change.0);
        if !change.1.is_empty() {
            h.push(change);
        }
        h
    };
    for (change, want) in [
        (("expo-platform", ""), StatusCode::BAD_REQUEST),
        (("expo-platform", "web"), StatusCode::BAD_REQUEST),
        (("expo-runtime-version", ""), StatusCode::BAD_REQUEST),
        (
            ("expo-runtime-version", "../../etc"),
            StatusCode::BAD_REQUEST,
        ),
        (("expo-runtime-version", ".."), StatusCode::BAD_REQUEST),
        (("expo-protocol-version", "2"), StatusCode::NOT_ACCEPTABLE),
        (("accept", "text/html"), StatusCode::NOT_ACCEPTABLE),
    ] {
        let got = get(&app, "/updates/manifest", &with(change)).await;
        assert_eq!(got.status, want, "{change:?}");
    }
    // A client that takes only JSON gets the manifest alone.
    let got = get(
        &app,
        "/updates/manifest",
        &with(("accept", "application/json")),
    )
    .await;
    assert_eq!(got.status, StatusCode::OK);
    assert_eq!(header(&got, "content-type"), "application/json");
    let manifest: Value = serde_json::from_slice(&got.body).unwrap();
    assert_eq!(manifest["id"], "22222222-2222-4222-8222-222222222222");
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn an_update_serves_the_files_it_lists_with_their_types_and_nothing_else() {
    let root = published("assets");
    let app = app("assets", Some(root.clone()));
    let base = format!("/updates/assets/{RUNTIME_A}/20261212T110000Z-22222222");
    let got = get(
        &app,
        &format!("{base}/_expo/static/js/ios/entry-1.hbc"),
        &[LOGIN],
    )
    .await;
    assert_eq!(got.status, StatusCode::OK);
    assert_eq!(header(&got, "content-type"), "application/javascript");
    assert_eq!(
        header(&got, "cache-control"),
        "public, max-age=31536000, immutable"
    );
    assert_eq!(got.body, b"bundle 22222222-2222-4222-8222-222222222222");
    // expo export names assets by hash, without an extension: the type is update.json's.
    let got = get(&app, &format!("{base}/assets/5f1c"), &[LOGIN]).await;
    assert_eq!(got.status, StatusCode::OK);
    assert_eq!(header(&got, "content-type"), "image/png");
    assert_eq!(got.body, b"\x89PNG icon");
    for bad in [
        format!("{base}/update.json"),
        format!("{base}/assets/missing"),
        format!("{base}/../20261212T100000Z-11111111/update.json"),
        format!("/updates/assets/{RUNTIME_A}/../../etc/passwd"),
        format!("/updates/assets/{RUNTIME_A}/half-written/assets/5f1c"),
        "/updates/assets/".to_string(),
        "/updates/elsewhere".to_string(),
    ] {
        let got = get(&app, &bad, &[LOGIN]).await;
        assert_eq!(got.status, StatusCode::NOT_FOUND, "{bad}");
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn updates_are_for_the_owner_and_a_token_sent_must_be_paired() {
    let root = published("auth");
    let app = app("auth", Some(root.clone()));
    let code = app.devices.offer(pairing::now()).unwrap();
    let (_, token) = app.devices.pair(&code, "iPhone", pairing::now()).unwrap();
    let bearer = format!("Bearer {token}");
    let with = |extra: &[(&'static str, &str)], login: Option<&'static str>| {
        let mut h: Vec<(&str, String)> = IPHONE.iter().map(|(k, v)| (*k, v.to_string())).collect();
        h.push(("expo-runtime-version", RUNTIME_A.into()));
        if let Some(l) = login {
            h.push(("tailscale-user-login", l.into()));
        }
        h.extend(extra.iter().map(|(k, v)| (*k, v.to_string())));
        h
    };
    let status = |h: Vec<(&'static str, String)>| {
        let app = app.clone();
        async move {
            let pairs: Vec<(&str, &str)> = h.iter().map(|(k, v)| (*k, v.as_str())).collect();
            get(&app, "/updates/manifest", &pairs).await.status
        }
    };
    assert_eq!(
        status(with(&[], None)).await,
        StatusCode::FORBIDDEN,
        "no tailnet login"
    );
    assert_eq!(
        status(with(&[], Some("friend@example.com"))).await,
        StatusCode::FORBIDDEN,
        "another tailnet user"
    );
    assert_eq!(
        status(with(&[("authorization", "Bearer made-up")], Some(OWNER))).await,
        StatusCode::UNAUTHORIZED,
        "a token that isn't paired"
    );
    assert_eq!(
        status(with(&[("authorization", &bearer)], Some(OWNER))).await,
        StatusCode::OK,
        "the paired app's token"
    );
    // As for the web app's files, the owner needs no token.
    assert_eq!(
        status(with(&[], Some(OWNER))).await,
        StatusCode::OK,
        "the owner"
    );
    let asset = format!("/updates/assets/{RUNTIME_A}/20261212T110000Z-22222222/assets/5f1c");
    assert_eq!(get(&app, &asset, &[]).await.status, StatusCode::FORBIDDEN);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn without_updates_the_server_says_so() {
    let app = app("off", None);
    let got = get(&app, "/updates/manifest", &manifest_request(RUNTIME_A)).await;
    assert_eq!(got.status, StatusCode::NOT_FOUND);
    assert_eq!(
        String::from_utf8(got.body).unwrap(),
        "This machine doesn't serve app updates (start it with --updates DIR)."
    );
}
