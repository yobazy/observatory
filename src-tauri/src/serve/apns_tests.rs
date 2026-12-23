use super::*;
use ring::signature::KeyPair;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;

/// A .p8 file as Apple gives one (PKCS#8 P-256, PEM), made here, and its
/// public key for checking signatures.
pub fn test_key() -> (String, Vec<u8>) {
    let rng = SystemRandom::new();
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
    let pair =
        EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng).unwrap();
    let b64 = B64.encode(pkcs8.as_ref());
    let lines: Vec<&str> = b64
        .as_bytes()
        .chunks(64)
        .map(|c| std::str::from_utf8(c).unwrap())
        .collect();
    let pem = format!(
        "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n",
        lines.join("\n")
    );
    (pem, pair.public_key().as_ref().to_vec())
}

/// APNs on 127.0.0.1, answering every request with `code` and `body`, and
/// handing each one's head and body over.
pub fn fake_apns(
    code: u16,
    body: &'static str,
) -> (String, std::sync::mpsc::Receiver<(String, Vec<u8>)>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut head = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                head.push_str(&line);
            }
            let len = head
                .lines()
                .find_map(|l| {
                    l.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .map(|v| v.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            let mut got = vec![0; len];
            reader.read_exact(&mut got).unwrap();
            let _ = write!(
                stream,
                "HTTP/1.1 {code} X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = tx.send((head, got));
        }
    });
    (url, rx)
}

fn b64url(s: &str) -> Vec<u8> {
    B64URL.decode(s).unwrap()
}

fn apns(host: &str) -> (Apns, Vec<u8>) {
    let (pem, public) = test_key();
    let a = Apns::new(&pem, "KEY1234567", "TEAM123456", DEFAULT_TOPIC, host).unwrap();
    (a, public)
}

fn waiting_note() -> Note {
    Note {
        title: "agent-1 is waiting on you".into(),
        body: "demo-api on fix-login".into(),
        thread: Some("a1".into()),
        waiting: 2,
        project: Some("p1".into()),
        needs_you: true,
        open: None,
    }
}

#[test]
fn the_provider_token_is_es256_with_the_key_id_and_team() {
    let (a, public) = apns(PRODUCTION);
    let token = a.token(1_000).unwrap();
    let parts: Vec<&str> = token.split('.').collect();
    assert_eq!(parts.len(), 3);
    let header: Value = serde_json::from_slice(&b64url(parts[0])).unwrap();
    assert_eq!(header, json!({ "alg": "ES256", "kid": "KEY1234567" }));
    let claims: Value = serde_json::from_slice(&b64url(parts[1])).unwrap();
    assert_eq!(claims, json!({ "iss": "TEAM123456", "iat": 1_000 }));
    let sig = b64url(parts[2]);
    assert_eq!(sig.len(), 64, "ES256 is r and s, 32 bytes each");
    ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, public)
        .verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &sig)
        .unwrap();
}

#[test]
fn the_provider_token_is_kept_fifty_minutes_then_made_again() {
    let (a, _) = apns(PRODUCTION);
    let first = a.token(1_000).unwrap();
    assert_eq!(a.token(1_000 + 50 * 60 - 1).unwrap(), first);
    let next = a.token(1_000 + 50 * 60).unwrap();
    assert_ne!(next, first);
    let claims: Value = serde_json::from_slice(&b64url(next.split('.').nth(1).unwrap())).unwrap();
    assert_eq!(claims["iat"], 1_000 + 50 * 60);
}

#[test]
fn a_waiting_note_carries_its_category_group_badge_and_link() {
    assert_eq!(
        payload(&waiting_note(), "pc", Some(2)),
        json!({
            "aps": {
                "alert": { "title": "agent-1 is waiting on you", "body": "demo-api on fix-login" },
                "sound": "default",
                "badge": 2,
                "thread-id": "p1",
                "category": "THREAD_NEEDS_YOU",
            },
            "machine": "pc",
            "thread": "a1",
            "link": "/?thread=a1",
        })
    );
}

#[test]
fn a_finished_note_has_no_category_and_a_test_no_thread() {
    let finished = Note {
        title: "agent-1 finished".into(),
        needs_you: false,
        open: None,
        ..waiting_note()
    };
    let p = payload(&finished, "pc", Some(1));
    assert_eq!(p["aps"].get("category"), None);
    assert_eq!(p["aps"]["thread-id"], "p1");
    let test = Note {
        title: "Observatory on pc".into(),
        body: String::new(),
        thread: None,
        waiting: 0,
        project: None,
        needs_you: false,
        open: None,
    };
    assert_eq!(
        payload(&test, "pc", None),
        json!({
            "aps": { "alert": { "title": "Observatory on pc" }, "sound": "default", "thread-id": "observatory" },
            "machine": "pc",
        })
    );
}

#[test]
fn apple_saying_a_token_is_gone_or_bad_drops_it_and_nothing_else_does() {
    assert_eq!(classify("200", ""), Sent::Delivered);
    assert_eq!(classify("410", r#"{"reason":"Unregistered"}"#), Sent::Gone);
    assert_eq!(
        classify("400", r#"{"reason":"BadDeviceToken"}"#),
        Sent::Gone
    );
    assert_eq!(
        classify("400", r#"{"reason":"DeviceTokenNotForTopic"}"#),
        Sent::Failed("APNs answered 400 DeviceTokenNotForTopic".into())
    );
    assert_eq!(
        classify("403", r#"{"reason":"InvalidProviderToken"}"#),
        Sent::Failed("APNs answered 403 InvalidProviderToken".into())
    );
    assert_eq!(
        classify("500", "oops"),
        Sent::Failed("APNs answered 500".into())
    );
}

#[test]
fn only_a_hex_device_token_is_taken() {
    let token = "AB".repeat(32);
    assert_eq!(device_token_ok(&token), Some("ab".repeat(32)));
    assert_eq!(device_token_ok("abc"), None);
    assert_eq!(device_token_ok(&"zz".repeat(32)), None);
    assert_eq!(device_token_ok(&format!("{}/../x", "ab".repeat(32))), None);
    assert_eq!(device_token_ok(&"a".repeat(201)), None);
}

#[test]
fn without_a_key_apns_is_off_and_a_half_set_up_one_is_refused() {
    assert!(parse(Config::default()).unwrap().is_none());
    let dir = std::env::temp_dir().join(format!("obs-apns-key-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let key = dir.join("AuthKey.p8");
    std::fs::write(&key, test_key().0).unwrap();
    let with = |key_id: Option<&str>, team: Option<&str>| Config {
        key: Some(key.display().to_string()),
        key_id: key_id.map(String::from),
        team_id: team.map(String::from),
        ..Config::default()
    };
    assert!(parse(with(None, Some("T"))).is_err());
    assert!(parse(with(Some("K"), None)).is_err());
    let a = parse(with(Some("K"), Some("T"))).unwrap().unwrap();
    assert_eq!(
        (a.topic.as_str(), a.host.as_str()),
        (DEFAULT_TOPIC, PRODUCTION)
    );
    let a = parse(Config {
        topic: Some("dev.example.app".into()),
        sandbox: Some("1".into()),
        ..with(Some("K"), Some("T"))
    })
    .unwrap()
    .unwrap();
    assert_eq!(
        (a.topic.as_str(), a.host.as_str()),
        ("dev.example.app", SANDBOX)
    );
    std::fs::write(
        &key,
        "-----BEGIN PRIVATE KEY-----\nbm90IGEga2V5\n-----END PRIVATE KEY-----\n",
    )
    .unwrap();
    assert!(parse(with(Some("K"), Some("T"))).is_err());
}

#[test]
fn a_device_says_which_apns_it_belongs_to() {
    let (a, _) = apns("http://127.0.0.1:1");
    assert_eq!(a.host_for(None), "http://127.0.0.1:1");
    assert_eq!(a.host_for(Some(true)), SANDBOX);
    assert_eq!(a.host_for(Some(false)), PRODUCTION);
}

#[test]
fn a_push_goes_with_its_token_topic_and_payload() {
    let (url, rx) = fake_apns(200, "");
    let (a, _) = apns(&url);
    let device = "ab".repeat(32);
    assert_eq!(
        a.send_one(
            &device,
            None,
            &Push::note(&waiting_note(), "pc", Some(2)),
            1_000
        ),
        Sent::Delivered
    );
    let (head, body) = rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
    assert!(
        head.starts_with(&format!("POST /3/device/{device} ")),
        "{head}"
    );
    let lower = head.to_ascii_lowercase();
    let jwt = a.token(1_000).unwrap().to_ascii_lowercase();
    assert!(lower.contains(&format!("authorization: bearer {jwt}\r\n")));
    assert!(lower.contains("apns-topic: dev.bazil.observatory.mobile\r\n"));
    assert!(lower.contains("apns-push-type: alert\r\n"));
    assert!(lower.contains("apns-collapse-id: a1\r\n"));
    let sent: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(sent, payload(&waiting_note(), "pc", Some(2)));
}

#[tokio::test]
async fn a_token_apns_says_is_gone_is_dropped_from_its_device() {
    let (url, rx) = fake_apns(410, r#"{"reason":"Unregistered"}"#);
    let (a, _) = apns(&url);
    let dir = std::env::temp_dir().join(format!("obs-apns-gone-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let devices = Arc::new(Devices::open(&dir));
    let (phone, _) = devices
        .pair(&devices.offer(1).unwrap(), "Phone", 1)
        .unwrap();
    let (other, _) = devices
        .pair(&devices.offer(1).unwrap(), "Other", 1)
        .unwrap();
    devices
        .set_apns(&phone.id, Some("ab".repeat(32)), None)
        .unwrap();
    let to = Phones {
        apns: Arc::new(a),
        devices: devices.clone(),
        icon: Arc::new(Icon::open(&dir)),
    };
    send_all(to, waiting_note(), "pc".into()).await;
    // One push: the device without a token gets none.
    rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
    assert!(rx
        .recv_timeout(std::time::Duration::from_millis(300))
        .is_err());
    let list = devices.list();
    assert_eq!(list.len(), 2, "the device stays paired");
    assert!(list.iter().all(|d| d.apns.is_none()));
    assert!(list.iter().any(|d| d.id == other.id));
}
