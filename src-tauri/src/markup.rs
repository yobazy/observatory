//! Marked-up screenshots handed to an agent: saved as PNGs in the system's
//! temp folder, which a thread may read without asking (it's outside your
//! home; ~/Library, where the app's own files are, is off limits to threads,
//! scope_guard.rs).

use base64::Engine;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// The biggest picture kept: well past any screen.
const MAX_BYTES: usize = 20 * 1024 * 1024;

fn folder() -> PathBuf {
    std::env::temp_dir().join("observatory-markups")
}

/// A PNG data URL's bytes, if it is a PNG within the size kept.
pub(crate) fn png_bytes(png: &str) -> Result<Vec<u8>, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png.trim_start_matches("data:image/png;base64,"))
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("the picture is too big".into());
    }
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("that isn't a PNG".into());
    }
    Ok(bytes)
}

/// Save `png` (base64) as a new file and say where.
#[tauri::command]
pub fn save_markup(png: String) -> Result<PathBuf, String> {
    let bytes = png_bytes(&png)?;
    let dir = folder();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let path = dir.join(format!("markup-{ms}.png"));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pngs_are_saved() {
        assert!(save_markup("data:image/png;base64,aGVsbG8=".into()).is_err());
        let png = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nrest");
        let path = save_markup(format!("data:image/png;base64,{png}")).unwrap();
        assert!(path.starts_with(folder()));
        assert!(path.to_string_lossy().ends_with(".png"));
        std::fs::remove_file(path).unwrap();
    }
}
