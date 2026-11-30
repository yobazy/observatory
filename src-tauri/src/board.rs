//! The pop-out mini board (MiniBoard.tsx, miniBoard.ts): a second, small
//! window that stays on top, showing the same app page in its board mode.
//! It gets its cards from the main window over events, so it opens no
//! connection of its own. Its size and place are remembered by the page.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "board";

/// Open the board, or bring it forward when it's open. `bounds` is where it
/// was last (logical pixels), already checked by the page.
#[tauri::command]
pub fn open_board(
    app: AppHandle,
    x: Option<f64>,
    y: Option<f64>,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        w.show().map_err(|e| e.to_string())?;
        return w.set_focus().map_err(|e| e.to_string());
    }
    let mut b =
        WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("index.html?view=board".into()))
            .title("Observatory board")
            .inner_size(width.clamp(240.0, 4000.0), height.clamp(260.0, 4000.0))
            .min_inner_size(240.0, 260.0)
            .always_on_top(true)
            .resizable(true)
            .focused(false);
    if let (Some(x), Some(y)) = (x, y) {
        b = b.position(x, y);
    }
    b.build().map(|_| ()).map_err(|e| e.to_string())
}
