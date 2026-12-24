//! A picture of a webview as WebKit draws it: a page in the in-app browser,
//! frozen while a menu is over it or taken to mark up, and the app's own
//! window for the preview and a moment. Needs no Screen Recording.

use crate::browser::Bounds;
use tauri::{AppHandle, Manager, Runtime, Webview};

/// A picture of what a webview shows, as PNG: the browser's page, or part of
/// the app's own window (`rect`, in its logical pixels) for the preview.
/// `quick` makes it a JPEG, which a big page is encoded to in a tenth of the
/// time, for the picture that stands in for a page under a menu.
#[tauri::command]
pub async fn snapshot<R: Runtime>(
    app: AppHandle<R>,
    label: String,
    rect: Option<Bounds>,
    quick: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    let view = app
        .get_webview(&label)
        .ok_or_else(|| format!("no {label} webview"))?;
    let picture = take_snapshot(&view, rect, quick.unwrap_or(false)).await?;
    Ok(tauri::ipc::Response::new(picture))
}

#[cfg(target_os = "macos")]
pub(crate) async fn take_snapshot<R: Runtime>(
    view: &Webview<R>,
    rect: Option<Bounds>,
    quick: bool,
) -> Result<Vec<u8>, String> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSImageCompressionFactor,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{NSDictionary, NSError, NSNumber};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
    use std::sync::Mutex;
    use std::time::Duration;

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<Vec<u8>, String>>();
    let tx = std::sync::Arc::new(Mutex::new(Some(tx)));
    view.with_webview(move |platform| {
        let done = move |result: Result<Vec<u8>, String>| {
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(result);
            }
        };
        // with_webview runs this on the main thread, where WebKit lives.
        let Some(mtm) = MainThreadMarker::new() else {
            return done(Err("not on the main thread".into()));
        };
        // Safety: wry's webview on macOS is a WKWebView, alive for this call.
        let web: &WKWebView = unsafe { &*(platform.inner() as *const WKWebView) };
        let config = unsafe { WKSnapshotConfiguration::new(mtm) };
        if let Some(r) = rect {
            unsafe {
                config.setRect(CGRect::new(
                    CGPoint::new(r.x, r.y),
                    CGSize::new(r.w.max(1.0), r.h.max(1.0)),
                ))
            };
        }
        let done = Mutex::new(Some(done));
        let handler = RcBlock::new(move |image: *mut NSImage, _err: *mut NSError| {
            let Some(done) = done.lock().unwrap().take() else {
                return;
            };
            // Safety: WebKit hands over an NSImage, or null on failure.
            let Some(image) = (unsafe { image.as_ref() }) else {
                return done(Err("WebKit couldn't take the picture".into()));
            };
            let (kind, options) = if quick {
                let quality = NSNumber::new_f64(0.9);
                // Safety: a string AppKit always has.
                let key = unsafe { NSImageCompressionFactor };
                (
                    NSBitmapImageFileType::JPEG,
                    NSDictionary::from_slices(&[key], &[quality.as_ref()]),
                )
            } else {
                (NSBitmapImageFileType::PNG, NSDictionary::new())
            };
            let picture = image
                .TIFFRepresentation()
                .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
                .and_then(|rep| unsafe { rep.representationUsingType_properties(kind, &options) })
                .map(|data| data.to_vec());
            done(picture.ok_or_else(|| "couldn't encode the picture".into()));
        });
        unsafe { web.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler) };
    })
    .map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(5), rx)
        .await
        .map_err(|_| "the picture took too long".to_string())?
        .map_err(|e| e.to_string())?
}

#[cfg(not(target_os = "macos"))]
pub(crate) async fn take_snapshot<R: Runtime>(
    _view: &Webview<R>,
    _rect: Option<Bounds>,
    _quick: bool,
) -> Result<Vec<u8>, String> {
    Err("pictures of a page are macOS only".into())
}
