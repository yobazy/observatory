//! What the reply box's + and a paste need from this Mac (attach.ts): a
//! pasted picture saved as a file, since an agent is only ever given a path;
//! a piece of the screen you pick; and the files copied in Finder, by where
//! they are rather than as copies. What's saved goes where a phone's photos
//! do (serve/uploads.rs), which a thread's agent may read.

use crate::serve::uploads::{folder, make_dir, stamped};
use std::path::PathBuf;
use tauri::ipc::{InvokeBody, Request};

/// The most a pasted file may be: it goes through the webview whole.
const MAX_BYTES: usize = 200 << 20;

/// Where a file called `name` goes, for `thread` when there is one yet.
fn place(thread: &str, name: &str) -> Result<PathBuf, String> {
    let dir = folder((!thread.is_empty()).then_some(thread));
    make_dir(&dir).map_err(|e| format!("Couldn't make {}: {e}", dir.display()))?;
    Ok(dir.join(stamped(name)))
}

fn save(thread: &str, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if bytes.is_empty() {
        return Err("it's empty".into());
    }
    if bytes.len() > MAX_BYTES {
        return Err("it's over 200 MB. Drop it here from Finder instead".into());
    }
    let path = place(thread, name)?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

/// A header's text, percent-encoded by the page as headers are ASCII.
fn header(request: &Request<'_>, name: &str) -> String {
    let raw = request.headers().get(name).and_then(|v| v.to_str().ok());
    String::from_utf8_lossy(&crate::preview::percent_decode(raw.unwrap_or(""))).into_owned()
}

/// Save the request's body, a pasted file, and give its path. Its name and
/// thread come as headers, so the bytes needn't be spelled out as JSON.
#[tauri::command]
pub async fn attach_save(request: Request<'_>) -> Result<PathBuf, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("there was no file in it".into());
    };
    save(
        &header(&request, "x-thread"),
        &header(&request, "x-name"),
        bytes,
    )
}

/// Pick a part of the screen, or a window with Space, as ⇧⌘4 does: the
/// picture's path, or None when Esc was pressed.
#[tauri::command]
pub async fn attach_screenshot(thread: String) -> Result<Option<PathBuf>, String> {
    #[cfg(target_os = "macos")]
    {
        if !crate::moments::may_capture() {
            return Err("Allow Observatory under System Settings › Privacy & Security › Screen Recording, then try again".into());
        }
        let out = place(&thread, "screenshot.png")?;
        let to = out.clone();
        tauri::async_runtime::spawn_blocking(move || {
            std::process::Command::new("screencapture")
                .args(["-i", "-x"])
                .arg(to)
                .status()
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
        // It exits the same way whether a picture was taken or not.
        Ok(out.exists().then_some(out))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = thread;
        Err("Screenshots are only taken on a Mac".into())
    }
}

/// The files on `board`, by where each is.
#[cfg(target_os = "macos")]
fn files_on(board: &objc2_app_kit::NSPasteboard) -> Vec<String> {
    use objc2_foundation::NSURL;
    let Some(items) = board.pasteboardItems() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| item.stringForType(unsafe { objc2_app_kit::NSPasteboardTypeFileURL }))
        // Finder's are by the file's number: filePathURL says its path.
        .filter_map(|url| NSURL::URLWithString(&url)?.filePathURL()?.path())
        .map(|path| path.to_string())
        .collect()
}

/// The files on the clipboard, copied in Finder: where each one is. None
/// for a picture that's on it as a picture.
#[tauri::command]
pub fn pasted_paths() -> Vec<String> {
    #[cfg(target_os = "macos")]
    return files_on(&objc2_app_kit::NSPasteboard::generalPasteboard());
    #[cfg(not(target_os = "macos"))]
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pasted_picture_is_saved_whole_in_its_threads_folder() {
        let thread = format!("test-{}", std::process::id());
        let path = save(&format!("../{thread}"), "../my shot.png", &[7u8; 3000]).unwrap();
        let dir = folder(Some(&thread));
        assert_eq!(path.parent().unwrap(), dir);
        assert!(path.to_string_lossy().ends_with("-my-shot.png"));
        assert_eq!(std::fs::read(&path).unwrap(), vec![7u8; 3000]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_empty_or_huge_file_is_refused() {
        assert!(save("t", "a.png", &[]).is_err());
        assert!(save("t", "a.png", &vec![0u8; MAX_BYTES + 1]).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn files_copied_in_finder_are_where_they_are_and_a_picture_is_none() {
        use objc2_app_kit::{NSPasteboard, NSPasteboardTypeFileURL, NSPasteboardTypeString};
        use objc2_foundation::{NSString, NSURL};
        let file = std::env::temp_dir().join(format!("obs copied é {}.txt", std::process::id()));
        std::fs::write(&file, "x").unwrap();
        // One of the test's own, not the clipboard.
        let board = NSPasteboard::pasteboardWithUniqueName();
        let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
        // By the file's number, as Finder puts it.
        let by_number = url.fileReferenceURL().unwrap().absoluteString().unwrap();
        assert!(by_number.to_string().contains(".file/id="));
        board.clearContents();
        board.setString_forType(&by_number, unsafe { NSPasteboardTypeFileURL });
        let got = files_on(&board);
        assert_eq!(got.len(), 1);
        assert_eq!(
            std::fs::canonicalize(&got[0]).unwrap(),
            std::fs::canonicalize(&file).unwrap()
        );
        board.clearContents();
        board.setString_forType(&NSString::from_str("words"), unsafe {
            NSPasteboardTypeString
        });
        assert!(files_on(&board).is_empty());
        std::fs::remove_file(&file).unwrap();
    }
}
