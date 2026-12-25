//! Keeps a window's page the size of its window. On macOS Tauri notes a resize
//! in pixels and turns it into points a moment later, at whatever scale the
//! window has by then. When the displays change in between (the Mac wakes, one
//! is unplugged), the page is laid out twice as wide as its window, or half,
//! and stays so until the next resize. So after a resize or a change of scale,
//! the page is measured against the window again.

use crate::window_place::after_queued;
use tauri::{LogicalPosition, LogicalSize, Manager, Rect, Window, WindowEvent};

pub fn on_event(window: &Window, event: &WindowEvent) {
    if !cfg!(target_os = "macos")
        || !matches!(
            event,
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
        )
    {
        return;
    }
    // Tauri sizes the page after this handler, so look once it has.
    let window = window.clone();
    after_queued(move || {
        if let Err(e) = fit(&window) {
            eprintln!("page fit: {e}");
        }
    });
}

/// On the main thread, where the size and the scale are read together.
fn fit(window: &Window) -> tauri::Result<()> {
    // The window's own page, not the previews shown over it.
    let Some(page) = window.get_webview(window.label()) else {
        return Ok(());
    };
    let scale = window.scale_factor()?;
    let want = window.inner_size()?.to_logical::<f64>(scale);
    let have = page.bounds()?.size.to_logical::<f64>(scale);
    if fits(have, want) {
        return Ok(());
    }
    page.set_bounds(Rect {
        position: LogicalPosition::new(0.0, 0.0).into(),
        size: want.into(),
    })
}

/// Tauri drops the fraction of a point, so less than one apart is the same.
fn fits(have: LogicalSize<f64>, want: LogicalSize<f64>) -> bool {
    (have.width - want.width).abs() < 1.0 && (have.height - want.height).abs() < 1.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_sized_at_another_displays_scale_does_not_fit() {
        let window = LogicalSize::new(1512.0, 889.0);
        assert!(!fits(LogicalSize::new(3024.0, 1778.0), window));
        assert!(!fits(LogicalSize::new(756.0, 444.0), window));
    }

    #[test]
    fn a_dropped_fraction_still_fits() {
        let window = LogicalSize::new(1512.5, 889.5);
        assert!(fits(LogicalSize::new(1512.0, 889.0), window));
        assert!(!fits(LogicalSize::new(1511.0, 889.0), window));
    }
}
