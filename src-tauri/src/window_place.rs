//! The main window opens where it was left (S168). Its place is kept in one
//! file beside desktop.json, written once a move or resize settles and on
//! quit, and read by every launch. An update's relaunch (relaunch.rs) also
//! says whether the window was hidden, minimised or behind another app; any
//! other launch shows it, in front.
//!
//! Only the main window: the pet, Quick entry and the mini board place
//! themselves.

use nebula_core::settings;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Monitor, Window, WindowEvent};

/// How long after the last move or resize the place is written.
const SETTLE: Duration = Duration::from_millis(500);

/// The main window's place and state, in logical pixels.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
    pub fullscreen: bool,
    /// In the Dock: a relaunch opens it there again.
    #[serde(default)]
    pub minimized: bool,
    /// False when it was closed to the menu bar: a relaunch leaves it closed.
    pub visible: bool,
    /// False when another app was in front: a relaunch doesn't take focus.
    pub focused: bool,
}

impl Place {
    /// Numbers a window can have; a file edited by hand may say anything.
    fn sane(&self) -> bool {
        let far = |n: f64| n.is_finite() && n.abs() < 100_000.0;
        let long = |n: f64| far(n) && n >= 1.0;
        far(self.x) && far(self.y) && long(self.width) && long(self.height)
    }

    /// As every launch but an update's opens it: on screen and in front.
    fn shown(self) -> Place {
        Place {
            minimized: false,
            visible: true,
            focused: true,
            ..self
        }
    }
}

/// A rectangle in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    /// From a display's own pixels, which its scale turns into the logical
    /// ones windows are placed in, whatever the display beside it has.
    fn logical(at: (i32, i32), size: (u32, u32), scale: f64) -> Rect {
        Rect {
            x: at.0 as f64 / scale,
            y: at.1 as f64 / scale,
            width: size.0 as f64 / scale,
            height: size.1 as f64 / scale,
        }
    }

    /// How far `self` and `other` overlap, across and down; none is 0.
    fn overlap(&self, other: &Rect) -> (f64, f64) {
        let across = (self.x + self.width).min(other.x + other.width) - self.x.max(other.x);
        let down = (self.y + self.height).min(other.y + other.height) - self.y.max(other.y);
        if across > 0.0 && down > 0.0 {
            (across, down)
        } else {
            (0.0, 0.0)
        }
    }
}

impl From<&Place> for Rect {
    fn from(p: &Place) -> Rect {
        Rect {
            x: p.x,
            y: p.y,
            width: p.width,
            height: p.height,
        }
    }
}

/// A display: all of it, and what the menu bar and the Dock leave.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub bounds: Rect,
    pub work: Rect,
}

impl From<&Monitor> for Screen {
    fn from(m: &Monitor) -> Screen {
        let (scale, work) = (m.scale_factor(), m.work_area());
        Screen {
            bounds: Rect::logical(
                (m.position().x, m.position().y),
                (m.size().width, m.size().height),
                scale,
            ),
            work: Rect::logical(
                (work.position.x, work.position.y),
                (work.size.width, work.size.height),
                scale,
            ),
        }
    }
}

/// Whether enough of `p`'s title bar shows on one of `screens` to drag it by:
/// not on a display that's gone, nor above, below or beside the ones there.
fn reachable(p: &Place, screens: &[Screen]) -> bool {
    const BAR: f64 = 28.0;
    let bar = Rect {
        height: BAR,
        ..p.into()
    };
    screens.iter().any(|s| {
        let (across, down) = bar.overlap(&s.work);
        across >= 40.0 && down >= BAR / 2.0
    })
}

/// The display most of `p` is on.
fn screen_of<'a>(p: &Place, screens: &'a [Screen]) -> Option<&'a Screen> {
    let on = |s: &Screen| {
        let (across, down) = Rect::from(p).overlap(&s.bounds);
        across * down
    };
    screens
        .iter()
        .filter(|s| on(s) > 0.0)
        .max_by(|a, b| on(a).total_cmp(&on(b)))
}

/// How the window opens: `place`'s size and state, at `at`, or where the app
/// puts it when that's None.
#[derive(Debug, Clone, PartialEq)]
pub struct Opening {
    pub place: Place,
    pub at: Option<(f64, f64)>,
}

/// What this launch opens with: `update`, an update's relaunch, as it was;
/// else `saved`, shown and in front. `screens` has the main display first.
/// None, with nothing saved that reads, is the app's own size and place.
pub fn opening(update: Option<Place>, saved: Option<Place>, screens: &[Screen]) -> Option<Opening> {
    let mut place = update
        .filter(Place::sane)
        .or_else(|| saved.filter(Place::sane).map(Place::shown))?;
    if place.fullscreen {
        // Full screen is on a display, not at a point: one inside it.
        if let Some(s) = screen_of(&place, screens) {
            let at = (place.x.max(s.bounds.x), place.y.max(s.bounds.y));
            return Some(Opening {
                place,
                at: Some(at),
            });
        }
    }
    if reachable(&place, screens) {
        let at = Some((place.x, place.y));
        return Some(Opening { place, at });
    }
    // Its size may be a bigger display's than the one it opens on.
    if let Some(s) = screens.first() {
        place.width = place.width.min(s.work.width);
        place.height = place.height.min(s.work.height);
    }
    Some(Opening { place, at: None })
}

/// What to keep of `now`, given what was kept before. Full size or full
/// screen, the size and place to go back to are the last ones it had before,
/// on the same display.
pub fn remembered(last: Option<&Place>, now: Place, screens: &[Screen]) -> Place {
    if !now.maximized && !now.fullscreen {
        return now;
    }
    match last {
        Some(l) if l.sane() && screen_of(l, screens) == screen_of(&now, screens) => Place {
            x: l.x,
            y: l.y,
            width: l.width,
            height: l.height,
            // Full screen hides whether it was full size.
            maximized: if now.fullscreen {
                l.maximized
            } else {
                now.maximized
            },
            ..now
        },
        _ => now,
    }
}

/// The file for one copy of the app. Observatory and Observatory Dev have a
/// config folder each (app_dirs.rs); Observatory Live is a debug build with
/// Dev's identifier and Dev's folder, so it's told apart by name, and so is
/// any other debug build.
fn file_name(identifier: &str, debug: bool) -> &'static str {
    match (debug, identifier.ends_with(".devbuild")) {
        (false, _) => "window.json",
        (true, true) => "window-live.json",
        (true, false) => "window-debug.json",
    }
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    let debug = cfg!(debug_assertions);
    // Each sandbox's own (scripts/sandbox.sh).
    if let Some(p) = std::env::var_os("OBSERVATORY_WINDOW_FILE").filter(|p| debug && !p.is_empty())
    {
        return Some(p.into());
    }
    let dir = crate::app_dirs::config_dir().ok()?;
    Some(dir.join(file_name(&app.config().identifier, debug)))
}

/// The place in the file; None when it's missing or doesn't read.
fn read(path: &Path) -> Option<Place> {
    let o = settings::read_object(path).ok().flatten()?;
    serde_json::from_value(serde_json::Value::Object(o)).ok()
}

/// Whether it was written.
fn write(path: &Path, place: &Place) -> bool {
    let saved = serde_json::to_value(place)
        .map_err(|e| e.to_string())
        .and_then(|v| settings::write_json(path, &v).map_err(|e| e.to_string()));
    if let Err(e) = &saved {
        eprintln!("window place: {e}");
    }
    saved.is_ok()
}

/// The window's place as it is now, full size and all.
fn place_of(window: &Window) -> Option<Place> {
    let scale = window.scale_factor().ok()?;
    let at = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    Some(Place {
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized().unwrap_or(false),
        fullscreen: window.is_fullscreen().unwrap_or(false),
        minimized: window.is_minimized().unwrap_or(false),
        visible: window.is_visible().unwrap_or(true),
        focused: window.is_focused().unwrap_or(true),
    })
}

fn screens(monitors: Vec<Monitor>, main: Option<Monitor>) -> Vec<Screen> {
    let mut all: Vec<Screen> = monitors.iter().map(Screen::from).collect();
    if let Some(main) = main.as_ref().map(Screen::from) {
        all.sort_by_key(|s| *s != main);
    }
    all
}

/// What follows the main window while the app runs.
#[derive(Default)]
pub struct Keeper {
    /// What the file holds.
    last: Mutex<Option<Place>>,
    /// Counts moves and resizes, to tell when they stop.
    moves: AtomicU64,
    /// Something waits for them to, and then saves.
    waiting: AtomicBool,
    /// Opened full screen: what it goes back to when it first leaves.
    full: Mutex<Option<Full>>,
}

/// A window made full screen has no smaller size of its own to go back to.
struct Full {
    back: Place,
    /// In the middle of the display, not at `back`'s place.
    middle: bool,
    /// Seen full screen: some systems get there a moment after it opens.
    seen: bool,
}

/// The place an update's checkpoint holds: where the window goes back to,
/// and whether it's hidden, minimised or behind another app.
pub fn for_relaunch(app: &AppHandle) -> Option<Place> {
    // Not get_webview_window: there's none while the in-app browser is open.
    let now = place_of(&app.get_window("main")?)?;
    let screens = screens(app.available_monitors().unwrap_or_default(), None);
    let last = app.state::<Keeper>().last.lock().unwrap().clone();
    Some(remembered(last.as_ref(), now, &screens))
}

/// Read where the main window opens. What was saved stays the size to go back
/// to when it opens at full size.
pub fn at_launch(app: &AppHandle) -> Option<Opening> {
    let saved = path(app).and_then(|p| read(&p)).filter(Place::sane);
    let screens = screens(
        app.available_monitors().unwrap_or_default(),
        app.primary_monitor().ok().flatten(),
    );
    let open = opening(crate::relaunch::window_place(), saved.clone(), &screens);
    let keeper = app.state::<Keeper>();
    *keeper.last.lock().unwrap() = saved;
    if let Some(o) = open.as_ref().filter(|o| o.place.fullscreen) {
        // Its display gone, it goes back to its size, in the middle.
        let middle = o.at.is_none();
        if middle || reachable(&o.place, &screens) {
            *keeper.full.lock().unwrap() = Some(Full {
                back: o.place.clone(),
                middle,
                seen: false,
            });
        }
    }
    open
}

/// macOS opens a window at its usual size and then grows it to full size,
/// which shows. It's made hidden instead, and shown once it has grown.
fn grows_first(o: &Opening) -> bool {
    cfg!(target_os = "macos") && o.place.maximized && !o.place.fullscreen
}

type Builder<'a> = tauri::WebviewWindowBuilder<'a, tauri::Wry, AppHandle>;

/// `builder` with the window at `o`, so it's made in its place.
pub fn build<'a>(mut builder: Builder<'a>, o: &Opening) -> Builder<'a> {
    let (p, grows) = (&o.place, grows_first(o));
    if let Some((x, y)) = o.at {
        builder = builder.position(x, y);
    }
    builder
        .inner_size(p.width, p.height)
        // Full screen takes all of the display; full size waits behind it.
        .maximized(p.maximized && !p.fullscreen && !grows)
        .fullscreen(p.fullscreen)
        .visible(p.visible && !grows)
        .focused(p.focused)
}

/// What's left once the window is made.
pub fn finish(window: Window, o: &Opening) {
    let p = o.place.clone();
    if !grows_first(o) {
        if p.minimized {
            let _ = window.minimize();
        }
        return;
    }
    // Both this and the window's place are queued on the main thread, so
    // what's shown after them is in its place and at its size.
    let _ = window.maximize();
    after_queued(move || {
        if p.visible {
            let _ = window.show();
        }
        if p.minimized {
            let _ = window.minimize();
        } else if p.visible && p.focused {
            let _ = window.set_focus();
        }
    });
}

#[cfg(target_os = "macos")]
pub(crate) fn after_queued(then: impl FnOnce() + Send + 'static) {
    dispatch2::DispatchQueue::main().exec_async(then);
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn after_queued(then: impl FnOnce() + Send + 'static) {
    then();
}

/// Follow the main window's moves and resizes.
pub fn on_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    match event {
        // Gone by the time the app quits, when closing it does that.
        WindowEvent::CloseRequested { .. } => return save(app),
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {}
        _ => return,
    }
    let keeper = app.state::<Keeper>();
    left_full_screen(window, &keeper);
    keeper.moves.fetch_add(1, Ordering::SeqCst);
    // One waiter at a time, however many moves a drag makes.
    if keeper.waiting.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let keeper = app.state::<Keeper>();
        loop {
            let seen = keeper.moves.load(Ordering::SeqCst);
            tokio::time::sleep(SETTLE).await;
            if keeper.moves.load(Ordering::SeqCst) == seen {
                break;
            }
        }
        keeper.waiting.store(false, Ordering::SeqCst);
        save(&app);
    });
}

/// Write the place if it isn't what the file holds: once it settles, and on
/// quit for a move that hadn't.
pub fn save(app: &AppHandle) {
    let keeper = app.state::<Keeper>();
    // Asked before the lock is taken: the main thread answers, and may be
    // waiting for it.
    let Some(now) = app.get_window("main").and_then(|w| place_of(&w)) else {
        return;
    };
    let screens = screens(app.available_monitors().unwrap_or_default(), None);
    // A hidden or minimised window keeps its place on macOS, not everywhere.
    if !now.sane() || !(cfg!(target_os = "macos") || (now.visible && !now.minimized)) {
        return;
    }
    let mut last = keeper.last.lock().unwrap();
    let place = remembered(last.as_ref(), now, &screens).shown();
    if last.as_ref() == Some(&place) {
        return;
    }
    // One that didn't land is tried again, on quit if not before.
    if path(app).is_some_and(|p| write(&p, &place)) {
        *last = Some(place);
    }
}

/// The first time a window opened full screen leaves it, it goes back to the
/// size and place it had before.
fn left_full_screen(window: &Window, keeper: &Keeper) {
    let mut full = keeper.full.lock().unwrap();
    let Some(f) = full.as_mut() else { return };
    if window.is_fullscreen().unwrap_or(false) {
        f.seen = true;
        return;
    }
    if !f.seen {
        return;
    }
    let Some(Full { back, middle, .. }) = full.take() else {
        return;
    };
    drop(full);
    let _ = window.set_size(LogicalSize::new(back.width, back.height));
    if !middle {
        let _ = window.set_position(LogicalPosition::new(back.x, back.y));
    }
    // Queued behind the size, which decides whether there's anything to grow.
    let window = window.clone();
    after_queued(move || {
        if middle {
            let _ = window.center();
        }
        if back.maximized {
            let _ = window.maximize();
        }
    });
}

#[cfg(test)]
#[path = "window_place_tests.rs"]
mod tests;
