use super::*;
use serde_json::json;

fn at(x: f64, y: f64) -> Place {
    Place {
        x,
        y,
        width: 1200.0,
        height: 800.0,
        maximized: false,
        fullscreen: false,
        minimized: false,
        visible: true,
        focused: true,
    }
}

/// A display `x`, `y`, `w`, `h` with a 25 px menu bar.
fn screen(x: f64, y: f64, width: f64, height: f64) -> Screen {
    let bounds = Rect {
        x,
        y,
        width,
        height,
    };
    Screen {
        bounds,
        work: Rect {
            y: y + 25.0,
            height: height - 25.0,
            ..bounds
        },
    }
}

fn laptop() -> Screen {
    screen(0.0, 0.0, 1512.0, 982.0)
}

fn external() -> Screen {
    screen(1512.0, -200.0, 2560.0, 1440.0)
}

fn dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-window-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[test]
fn a_saved_window_opens_where_it_was() {
    let dir = dir("saved");
    let path = dir.join("nested").join("window.json");
    let place = Place {
        maximized: true,
        ..at(120.0, 64.5)
    };
    assert!(write(&path, &place));
    // A folder in the way: said, so it's tried again.
    assert!(!write(path.parent().unwrap(), &place));
    let open = opening(None, read(&path), &[laptop()]).unwrap();
    assert_eq!(open.at, Some((120.0, 64.5)));
    assert_eq!(open.place, place);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_missing_or_damaged_file_is_the_apps_own_place() {
    let dir = dir("damaged");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("window.json");
    assert_eq!(read(&path), None);
    for text in ["", "{\"x\": 12", "[]", "null", "{\"x\": 1, \"y\": 2}"] {
        std::fs::write(&path, text).unwrap();
        assert_eq!(read(&path), None, "{text}");
    }
    assert_eq!(opening(None, None, &[laptop()]), None);
    // It reads, but no window has such a size or place.
    for bad in [
        Place {
            width: 0.0,
            ..at(10.0, 40.0)
        },
        Place {
            height: -800.0,
            ..at(10.0, 40.0)
        },
        at(1e300, 40.0),
        at(f64::NAN, 40.0),
    ] {
        assert_eq!(opening(None, Some(bad), &[laptop()]), None);
    }
}

#[test]
fn a_window_on_a_display_that_is_gone_opens_where_the_app_puts_it() {
    let big = Place {
        width: 2400.0,
        height: 1300.0,
        ..at(1600.0, 0.0)
    };
    let both = opening(None, Some(big.clone()), &[laptop(), external()]).unwrap();
    assert_eq!(both.at, Some((1600.0, 0.0)));
    assert_eq!(both.place.width, 2400.0);
    // Unplugged: on the laptop's, no bigger than it.
    let alone = opening(None, Some(big), &[laptop()]).unwrap();
    assert_eq!(alone.at, None);
    assert_eq!((alone.place.width, alone.place.height), (1512.0, 957.0));
    assert_eq!(
        opening(None, Some(at(100.0, 60.0)), &[]).unwrap().at,
        None,
        "no display known"
    );
}

#[test]
fn a_title_bar_out_of_reach_is_not_opened_there() {
    let on = |x, y| reachable(&at(x, y), &[laptop()]);
    assert!(on(100.0, 60.0));
    assert!(on(0.0, 25.0));
    // Hanging off the left or the right, with some of it left to drag.
    assert!(on(-1100.0, 60.0));
    assert!(on(1400.0, 60.0));
    // A sliver isn't enough.
    assert!(!on(1490.0, 60.0));
    // Most of the window shows, its title bar doesn't.
    assert!(!on(100.0, -300.0));
    assert!(!on(100.0, 975.0));
}

#[test]
fn a_display_of_another_scale_is_measured_in_the_same_pixels() {
    // A 2x laptop, with a 1x display to its right: each reports its own pixels.
    let two = Rect::logical((0, 0), (3024, 1964), 2.0);
    let one = Rect::logical((1512, -200), (2560, 1440), 1.0);
    assert_eq!(two, laptop().bounds);
    assert_eq!(one, external().bounds);
    // The same display, now at 2x where it was 1x: half as big, so a window
    // on its far side isn't on it any more, and one near its corner is.
    let bounds = Rect::logical((3024, -400), (2560, 1440), 2.0);
    let scaled = Screen {
        bounds,
        work: bounds,
    };
    assert_eq!((bounds.x, bounds.width), (1512.0, 1280.0));
    let open = |p| opening(None, Some(p), &[laptop(), scaled]).unwrap().at;
    assert_eq!(open(at(3000.0, 0.0)), None);
    assert_eq!(open(at(1600.0, 0.0)), Some((1600.0, 0.0)));
}

#[test]
fn an_ordinary_launch_shows_the_window_and_a_relaunch_leaves_it_as_it_was() {
    let left = Place {
        minimized: true,
        visible: false,
        focused: false,
        ..at(100.0, 60.0)
    };
    let screens = [laptop()];
    let ordinary = opening(None, Some(left.clone()), &screens).unwrap();
    assert_eq!(ordinary.place, at(100.0, 60.0));
    let relaunch = opening(Some(left.clone()), Some(at(300.0, 90.0)), &screens).unwrap();
    assert_eq!(relaunch.place, left);
    assert_eq!(relaunch.at, Some((100.0, 60.0)));
    // A relaunch whose place doesn't read falls back to the saved one.
    let bad = Place { width: 0.0, ..left };
    let fallen = opening(Some(bad), Some(at(300.0, 90.0)), &screens).unwrap();
    assert_eq!(fallen.place, at(300.0, 90.0));
}

#[test]
fn full_size_and_full_screen_keep_the_size_to_go_back_to() {
    let screens = [laptop(), external()];
    let normal = at(100.0, 60.0);
    let full_size = Place {
        width: 1512.0,
        height: 957.0,
        maximized: true,
        ..at(0.0, 25.0)
    };
    let kept = remembered(Some(&normal), full_size.clone(), &screens);
    assert_eq!(
        kept,
        Place {
            maximized: true,
            ..normal.clone()
        }
    );
    // Full screen from there: still full size once it leaves.
    let full_screen = Place {
        width: 1512.0,
        height: 982.0,
        fullscreen: true,
        ..at(0.0, 0.0)
    };
    let both = remembered(Some(&kept), full_screen.clone(), &screens);
    assert!(both.maximized && both.fullscreen);
    assert_eq!((both.x, both.width), (100.0, 1200.0));
    // Nothing before it, or a place on the other display: its own.
    assert_eq!(remembered(None, full_size.clone(), &screens), full_size);
    let other = at(1700.0, 0.0);
    assert_eq!(
        remembered(Some(&other), full_screen.clone(), &screens),
        full_screen
    );
    assert_eq!(remembered(Some(&kept), other.clone(), &screens), other);
}

#[test]
fn full_screen_opens_on_the_display_it_was_on() {
    let full = Place {
        fullscreen: true,
        ..at(1500.0, -300.0)
    };
    let screens = [laptop(), external()];
    let open = opening(None, Some(full.clone()), &screens).unwrap();
    // A point inside that display, which is how it's told.
    assert_eq!(open.at, Some((1512.0, -200.0)));
    assert!(open.place.fullscreen);
    let gone = Place { x: 1700.0, ..full };
    let gone = opening(None, Some(gone), &[laptop()]).unwrap();
    assert_eq!(gone.at, None);
    assert!(gone.place.fullscreen);
}

#[test]
fn each_copy_of_the_app_has_its_own_file() {
    let id = "dev.bazil.observatory";
    let dev = "dev.bazil.observatory.devbuild";
    // These two are in folders of their own (app_dirs.rs).
    assert_eq!(file_name(id, false), "window.json");
    assert_eq!(file_name(dev, false), "window.json");
    // These share Dev's.
    assert_eq!(file_name(dev, true), "window-live.json");
    assert_eq!(file_name(id, true), "window-debug.json");
}

#[test]
fn an_older_checkpoints_place_still_reads() {
    let old = json!({
        "x": 1.5, "y": 30.0, "width": 1280.0, "height": 800.0,
        "maximized": false, "fullscreen": false, "visible": true, "focused": false
    });
    let place: Place = serde_json::from_value(old).unwrap();
    assert!(!place.minimized && place.sane());
}
