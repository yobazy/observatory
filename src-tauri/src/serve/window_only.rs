//! The commands a web client can't have, and how each is refused (commands.rs).

use serde_json::Value;

/// Need the Mac app's window, tray, Dock, editor or the in-app browser.
const WINDOW_ONLY: &[&str] = &[
    "show_main_window",
    "update_tray",
    "set_dock_icon",
    "open_board",
    "browser_open",
    "browser_place",
    "browser_go",
    "browser_navigate",
    "browser_zoom",
    "browser_close",
    "browser_find",
    "browser_poll",
    "browser_logs",
    "browser_clear_logs",
    "browser_comment",
    "browser_design",
    "snapshot",
    "pick_shot",
    "mockup_open",
    "mockup_place",
    "mockup_poll",
    "mockup_pins",
    "save_moment",
    "annotate_moment",
    "moment_screenshot",
    "moments_dir",
    "moment_bundle",
    "save_markup",
    "open_in_editor",
    "open_in_app",
    "list_editors",
    "open_worktree",
    "keep_awake",
    "control_reply",
    "automations_report",
    "automations_kickstart",
    "automations_status",
    "automations_log_preview",
    "watch_files",
    "unwatch_files",
    "read_preview_bytes",
    "pair_machine",
    "machine_hello",
    "machine_token",
    "forget_machine",
    "send_file_over",
];

pub fn not_here(cmd: &str) -> Value {
    if WINDOW_ONLY.contains(&cmd) {
        Value::String(format!("{cmd} is not available on the web."))
    } else {
        Value::String(format!("{cmd} is not available on the web yet."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_command_says_it_isnt_on_the_web() {
        assert_eq!(
            not_here("update_tray"),
            "update_tray is not available on the web."
        );
        assert_eq!(
            not_here("route_list"),
            "route_list is not available on the web yet."
        );
    }
}
