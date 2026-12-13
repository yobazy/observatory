use super::*;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-devices-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

const T: u64 = 1_800_000_000;

#[test]
fn a_code_pairs_one_device_once() {
    let devices = Devices::open(&temp_dir("once"));
    let code = devices.offer(T).unwrap();
    assert_eq!(code.len(), 8);
    let (device, token) = devices.pair(&code, "Bazil's iPhone", T + 5).unwrap();
    assert_eq!(device.name, "Bazil's iPhone");
    assert_eq!(device.created, T + 5);
    assert_eq!(devices.list(), vec![device.clone()]);
    assert_eq!(devices.verify(&token, T + 6).map(|d| d.id), Some(device.id));
    assert_eq!(
        devices.pair(&code, "Another phone", T + 7).map(|_| ()),
        Err(PairError::BadCode)
    );
    assert_eq!(devices.list().len(), 1);
}

#[test]
fn a_code_is_good_for_ten_minutes() {
    let devices = Devices::open(&temp_dir("expiry"));
    let code = devices.offer(T).unwrap();
    assert_eq!(
        devices.pair(&code, "Phone", T + 600).map(|_| ()),
        Err(PairError::BadCode)
    );
    let code = devices.offer(T).unwrap();
    assert!(devices.pair(&code, "Phone", T + 599).is_ok());
}

#[test]
fn a_code_is_typed_in_any_case_with_or_without_its_dash() {
    let devices = Devices::open(&temp_dir("typed"));
    let code = devices.offer(T).unwrap();
    let typed = format!(" {} ", show_code(&code).to_lowercase());
    assert!(devices.pair(&typed, "Phone", T).is_ok());
}

#[test]
fn five_wrong_codes_call_off_every_open_code() {
    let devices = Devices::open(&temp_dir("misses"));
    let code = devices.offer(T).unwrap();
    for _ in 0..4 {
        assert_eq!(
            devices.pair("WRONG-CODE", "x", T).map(|_| ()),
            Err(PairError::BadCode)
        );
    }
    assert_eq!(
        devices.pair("WRONG-CODE", "x", T).map(|_| ()),
        Err(PairError::TooManyTries)
    );
    // The real one is gone with them.
    assert_eq!(
        devices.pair(&code, "x", T).map(|_| ()),
        Err(PairError::BadCode)
    );
    assert!(devices.list().is_empty());
}

#[test]
fn only_hashes_are_kept_and_only_for_this_user() {
    use std::os::unix::fs::PermissionsExt;
    let dir = temp_dir("hashes");
    let devices = Devices::open(&dir);
    let code = devices.offer(T).unwrap();
    let offers = std::fs::read_to_string(dir.join("pair-offers.json")).unwrap();
    assert!(!offers.contains(&code));
    let (_, token) = devices.pair(&code, "Phone", T).unwrap();
    let kept = std::fs::read_to_string(dir.join("paired-devices.json")).unwrap();
    assert!(!kept.contains(&token));
    for file in ["paired-devices.json", "pair-offers.json"] {
        let mode = std::fs::metadata(dir.join(file))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600, "{file}");
    }
}

#[test]
fn a_revoked_or_unknown_token_is_refused() {
    let devices = Devices::open(&temp_dir("revoke"));
    let (a, token_a) = devices.pair(&devices.offer(T).unwrap(), "A", T).unwrap();
    let (b, token_b) = devices.pair(&devices.offer(T).unwrap(), "B", T).unwrap();
    assert_eq!(devices.verify("made-up", T), None);
    assert_eq!(devices.verify("", T), None);
    assert!(devices.revoke(&a.id).unwrap());
    assert!(!devices.revoke(&a.id).unwrap());
    assert_eq!(devices.verify(&token_a, T), None);
    assert_eq!(devices.verify(&token_b, T).map(|d| d.id), Some(b.id));
}

#[test]
fn a_device_is_seen_at_most_once_a_minute() {
    let devices = Devices::open(&temp_dir("seen"));
    let (_, token) = devices
        .pair(&devices.offer(T).unwrap(), "Phone", T)
        .unwrap();
    devices.verify(&token, T + 59).unwrap();
    assert_eq!(devices.list()[0].last_seen, T);
    devices.verify(&token, T + 60).unwrap();
    assert_eq!(devices.list()[0].last_seen, T + 60);
}

#[test]
fn an_apns_token_belongs_to_one_device_and_goes_when_dropped() {
    let devices = Devices::open(&temp_dir("apns"));
    let (a, _) = devices.pair(&devices.offer(T).unwrap(), "A", T).unwrap();
    let (b, _) = devices.pair(&devices.offer(T).unwrap(), "B", T).unwrap();
    let token = "ab".repeat(32);
    assert!(devices
        .set_apns(&a.id, Some(token.clone()), Some(true))
        .unwrap());
    assert_eq!(devices.list()[0].apns_sandbox, Some(true));
    // Re-registered from the other pairing: it moves.
    devices.set_apns(&b.id, Some(token.clone()), None).unwrap();
    let list = devices.list();
    assert_eq!((list[0].apns.clone(), list[0].apns_sandbox), (None, None));
    assert_eq!(list[1].apns.as_deref(), Some(token.as_str()));
    devices.drop_apns(&token).unwrap();
    assert_eq!(devices.list()[1].apns, None);
    assert!(!devices.set_apns("nope", Some(token), None).unwrap());
}

#[test]
fn a_device_name_is_one_short_line() {
    let devices = Devices::open(&temp_dir("name"));
    let (d, _) = devices
        .pair(&devices.offer(T).unwrap(), "  My\nPhone\u{7}  ", T)
        .unwrap();
    assert_eq!(d.name, "MyPhone");
    let (d, _) = devices.pair(&devices.offer(T).unwrap(), "   ", T).unwrap();
    assert_eq!(d.name, "Phone");
    let (d, _) = devices
        .pair(&devices.offer(T).unwrap(), &"x".repeat(100), T)
        .unwrap();
    assert_eq!(d.name.len(), 64);
}

#[test]
fn secrets_compare_equal_only_when_equal() {
    assert!(same_secret(b"abc", b"abc"));
    assert!(!same_secret(b"abc", b"abd"));
    assert!(!same_secret(b"abc", b"abcd"));
}
