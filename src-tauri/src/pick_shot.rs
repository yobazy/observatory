//! A cropped screenshot of the element picked in comment mode (pick.js,
//! pickPayload.ts), saved as a PNG under the app's data folder (`picks/`) so
//! the agent the comments go to can open it. On macOS it's the screen rect
//! the element covers (`screencapture -R`, which needs Screen Recording, as
//! moments do); on Linux the X display cropped with ffmpeg, as the sandbox
//! on the always-on PC runs. Elsewhere there's no screenshot and the comment
//! goes without one. Only the newest picks are kept.

use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(target_os = "linux")]
use std::process::Stdio;
use tauri::{AppHandle, WebviewWindow};

/// The most picks kept; older ones are deleted as new ones are saved.
const KEEP: usize = 200;
/// The largest side captured, in points, so a page-sized pick stays small.
const MAX_SIDE: f64 = 2400.0;
/// The farthest a rect may start from the window's corner, in points.
const MAX_AT: f64 = 100_000.0;

/// The element's rect on screen, in the window's points, clamped to sane
/// sizes: None when it has no area.
pub fn clamp_rect(x: f64, y: f64, w: f64, h: f64) -> Option<(i64, i64, i64, i64)> {
    if ![x, y, w, h].iter().all(|v| v.is_finite()) || w < 1.0 || h < 1.0 {
        return None;
    }
    // No screen is this far across: a bound keeps the sums below in range.
    Some((
        x.clamp(0.0, MAX_AT).round() as i64,
        y.clamp(0.0, MAX_AT).round() as i64,
        w.min(MAX_SIDE).round() as i64,
        h.min(MAX_SIDE).round() as i64,
    ))
}

/// Keep only the newest `keep` PNGs in `dir` (names sort by time).
pub fn prune(dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "png"))
        .collect();
    files.sort();
    let extra = files.len().saturating_sub(keep);
    for f in &files[..extra] {
        let _ = std::fs::remove_file(f);
    }
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
}

/// The rect in screen points: the window's content origin plus the rect.
#[cfg(target_os = "macos")]
fn capture(
    window: &WebviewWindow,
    (x, y, w, h): (i64, i64, i64, i64),
    out: &Path,
) -> Result<(), String> {
    if !unsafe { CGPreflightScreenCaptureAccess() } {
        return Err("Screen Recording isn't allowed for Observatory, so the comment goes without a screenshot".into());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    let sx = (origin.x as f64 / scale).round() as i64 + x;
    let sy = (origin.y as f64 / scale).round() as i64 + y;
    let status = Command::new("screencapture")
        .args(["-x", &format!("-R{sx},{sy},{w},{h}")])
        .arg(out)
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() || !out.exists() {
        return Err(format!("screencapture failed ({status})"));
    }
    Ok(())
}

/// The X display (the sandbox's virtual one) cropped to the rect, in
/// physical pixels.
#[cfg(target_os = "linux")]
fn capture(
    window: &WebviewWindow,
    (x, y, w, h): (i64, i64, i64, i64),
    out: &Path,
) -> Result<(), String> {
    if std::env::var_os("DISPLAY").is_none() {
        return Err("No X display to take a screenshot of".into());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    let px = |v: i64| (v as f64 * scale).round() as i64;
    let crop = format!(
        "crop={}:{}:{}:{}",
        px(w),
        px(h),
        origin.x as i64 + px(x),
        origin.y as i64 + px(y)
    );
    let dump = Command::new("xwd")
        .args(["-root", "-silent"])
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("xwd: {e}"))?;
    let status = Command::new("ffmpeg")
        .args([
            "-loglevel",
            "error",
            "-y",
            "-f",
            "xwd_pipe",
            "-i",
            "-",
            "-vf",
            &crop,
        ])
        .arg(out)
        .stdin(dump.stdout.ok_or("xwd gave no output")?)
        .status()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    if !status.success() || !out.exists() {
        return Err(format!("ffmpeg couldn't crop the screenshot ({status})"));
    }
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn capture(
    _window: &WebviewWindow,
    _rect: (i64, i64, i64, i64),
    _out: &Path,
) -> Result<(), String> {
    let _ = Command::new;
    Err("Screenshots are only taken on macOS and Linux".into())
}

/// Save a screenshot of the rect (window points, the element as the main
/// window shows it) and resolve with its path.
#[tauri::command]
pub async fn pick_shot(
    app: AppHandle,
    window: WebviewWindow,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<PathBuf, String> {
    let rect = clamp_rect(x, y, w, h).ok_or("the element has no size")?;
    let dir = crate::app_dirs::data_dir(&app)?.join("picks");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out = dir.join(format!("pick-{stamp}.png"));
    tauri::async_runtime::spawn_blocking(move || {
        capture(&window, rect, &out)?;
        prune(&dir, KEEP);
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rects_are_clamped_and_empty_ones_refused() {
        assert_eq!(clamp_rect(10.4, -3.0, 120.6, 40.0), Some((10, 0, 121, 40)));
        assert_eq!(clamp_rect(0.0, 0.0, 9000.0, 20.0), Some((0, 0, 2400, 20)));
        assert_eq!(clamp_rect(0.0, 0.0, 0.0, 20.0), None);
        assert_eq!(clamp_rect(f64::NAN, 0.0, 10.0, 20.0), None);
        assert_eq!(
            clamp_rect(1e300, 5.0, 10.0, 20.0),
            Some((100_000, 5, 10, 20))
        );
    }

    #[test]
    fn only_the_newest_picks_are_kept() {
        let dir = std::env::temp_dir().join(format!("observatory-picks-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for n in 1..=5 {
            std::fs::write(dir.join(format!("pick-{n}.png")), "").unwrap();
        }
        std::fs::write(dir.join("notes.txt"), "").unwrap();
        prune(&dir, 2);
        let mut left: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, ["notes.txt", "pick-4.png", "pick-5.png"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
