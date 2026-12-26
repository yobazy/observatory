// Free bytes on the single device with the most room. VRAM on two cards
// cannot be added together to fit one job.
#[cfg(any(target_os = "linux", test))]
fn largest(text: &str) -> Option<u64> {
    text.lines()
        .filter_map(|s| s.trim().parse::<u64>().ok()?.checked_mul(1024 * 1024))
        .max()
}

#[cfg(target_os = "linux")]
pub(super) fn free() -> Option<u64> {
    use std::process::Command;
    // A wedged driver must not stall every other load reading.
    if !std::path::Path::new("/usr/bin/nvidia-smi").is_file() {
        return None;
    }
    let out = Command::new("/usr/bin/timeout")
        .args([
            "-k",
            "1",
            "2",
            "/usr/bin/nvidia-smi",
            "--query-gpu=memory.free",
            "--format=csv,noheader,nounits",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    largest(std::str::from_utf8(&out.stdout).ok()?)
}

#[cfg(not(target_os = "linux"))]
pub(super) fn free() -> Option<u64> {
    None
}

#[test]
fn vram_is_per_card() {
    assert_eq!(largest(" 4096\nN/A\n8192\n"), Some(8 << 30));
    assert_eq!(largest("N/A"), None);
    assert_eq!(largest("0"), Some(0));
}
