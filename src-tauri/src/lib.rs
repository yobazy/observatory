mod activity;
mod agent_cli;
mod agents_installed;
mod app_dirs;
mod assistant;
mod attach;
mod autoclean;
mod automations;
mod awake;
mod board;
mod browser;
mod browser_logs;
mod cards;
mod claude_models;
mod cleanup;
mod cli_files;
mod close_line;
mod codex_find;
mod codex_launch;
mod codex_log;
mod codex_models;
mod control;
mod convo_search;
mod daemon;
mod daemon_env;
mod decisions_away;
mod dock;
mod drafting;
mod editor;
mod file_watch;
mod files;
mod gemini_find;
mod gemini_launch;
mod gemini_log;
mod gh;
mod git;
mod health;
mod icons;
mod lead_hand;
mod lead_record;
mod limits;
mod link_preview;
mod load;
mod local_settings;
mod machine_pair;
mod machine_send;
mod machine_window;
mod markup;
mod metrics;
mod mockup;
mod moments;
mod n8n;
mod nebula_setup;
mod notes;
mod open_in_app;
mod opencode_log;
mod origins;
mod outcomes;
mod page_fit;
mod pastes;
mod permission_claude;
mod permission_hooks;
mod permission_judge;
mod permission_lead;
mod permission_log;
mod permission_serve;
mod permissions;
mod phone_serve;
mod pick_shot;
mod preview;
mod project_add;
mod quick_entry;
mod reader_extras;
mod rebuildable;
mod relaunch;
mod relocate;
mod review;
mod review_record;
mod router;
mod run_free_launch;
mod schedules;
mod scope_guard;
mod screen_history;
mod serve;
mod serving;
mod settings;
mod shared_files;
mod snapshot;
mod spawn_on;
mod spawns;
mod stale;
mod start_points;
mod state_commands;
mod status_hooks;
mod step_output;
mod suggest;
mod suggest_shell;
mod sync;
mod team;
mod test_merge;
mod thread_edits;
mod thread_window;
mod title;
mod traffic;
mod transcript;
mod transcript_tasks;
mod tray;
mod trust;
mod turns;
mod usage;
mod uselog;
mod week;
mod window_place;
mod workspace_hooks;

/// Show and focus the main window, e.g. for the quick-capture hotkey.
#[tauri::command]
fn show_main_window(app: tauri::AppHandle) {
    tray::show_main(&app);
}

/// A window of the app's that links don't take over: one the page didn't
/// catch, or one asking for a window of its own, goes to the browser.
pub(crate) fn links_outside<'a>(
    app: &tauri::AppHandle,
    builder: tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>,
) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle> {
    let handle = app.clone();
    let opener = app.clone();
    builder
        // A link the page didn't catch would take the whole window to the
        // web, with nothing to come back by: the browser gets it instead.
        .on_navigation(move |to| {
            if mockup::app_window_keeps(to) {
                return true;
            }
            use tauri_plugin_opener::OpenerExt;
            let _ = opener.opener().open_url(to.as_str(), None::<&str>);
            false
        })
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https" | "mailto") {
                use tauri_plugin_opener::OpenerExt;
                let _ = handle.opener().open_url(url.as_str(), None::<&str>);
            }
            tauri::webview::NewWindowResponse::Deny
        })
}

/// The main window, made here rather than by tauri.conf.json (which has it
/// `create: false`) so a page asking for a new window, a `target=_blank`
/// link or `window.open`, gets the browser instead of a bare window of the app,
/// and so does a link that would take this one off the app.
fn main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .expect("tauri.conf.json has the main window")
        .clone();
    let mut builder = tauri::WebviewWindowBuilder::from_config(app, &config)?;
    // Where it was left, on every launch (window_place.rs).
    let open = window_place::at_launch(app);
    if let Some(open) = &open {
        builder = window_place::build(builder, open);
    }
    let window = links_outside(app, builder).build()?;
    if let Some(open) = &open {
        window_place::finish(window.as_ref().window(), open);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Each worktree's guard hook (scope_guard.rs) runs this binary for one
    // check, and so does S31's older per-lead hook.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some(scope_guard::SCOPE_FLAG) {
        std::process::exit(scope_guard::run_scope_cli(&args[1..]));
    }
    if args.first().map(String::as_str) == Some(scope_guard::FLAG) {
        std::process::exit(scope_guard::run_cli(&args[1..]));
    }
    // So do the status hooks (status_hooks.rs), in the background.
    if args.first().map(String::as_str) == Some(status_hooks::FLAG) {
        std::process::exit(status_hooks::run_cli(&args[1..]));
    }
    // The app without a window, for a browser or a phone (serve/).
    if args.first().map(String::as_str) == Some(serve::FLAG) {
        std::process::exit(serve::run_cli(&args[1..]));
    }
    // Pairing a phone with it, and the paired devices (serve/pair_cli.rs).
    if args.first().map(String::as_str) == Some(serve::PAIR_FLAG) {
        std::process::exit(serve::run_pair_cli(&args[1..]));
    }
    // The workflow metrics' report, for an agent on pc (metrics/report.rs).
    if args.first().map(String::as_str) == Some(metrics::FLAG) {
        std::process::exit(metrics::run_cli(&args[1..]));
    }
    // Run free's hook (permissions.rs) does the same.
    if args.first().map(String::as_str) == Some(permissions::FLAG) {
        std::process::exit(permissions::run_cli(&args[1..]));
    }
    // And bypass mode's launcher asks it whether a thread runs free.
    if args.first().map(String::as_str) == Some(run_free_launch::FLAG) {
        std::process::exit(run_free_launch::run_cli(&args[1..]));
    }
    // Antigravity's SessionStart hook notes a Gemini thread's conversation id.
    if args.first().map(String::as_str) == Some(gemini_launch::SESSION_HOOK_FLAG) {
        std::process::exit(gemini_launch::run_session_hook_cli(&args[1..]));
    }
    // A thread starting one on another machine (spawn_on/), and the hook
    // that hands threads its token.
    if let Some(code) = spawn_on::cli_entry(&args) {
        std::process::exit(code);
    }
    // Full builds and test runs, one or two at a time (load/).
    if let Some(code) = load::cli_entry(&args) {
        std::process::exit(code);
    }
    // And threads on this machine working together (team/).
    if args.first().map(String::as_str) == Some(team::TEAM) {
        std::process::exit(team::run_cli(&args[1..]));
    }
    // The assistant moving the app you wrote from (assistant/drive/).
    if args.first().map(String::as_str) == Some(assistant::drive::cli::APP) {
        std::process::exit(assistant::drive::cli::run(&args[1..]));
    }
    let builder = tauri::Builder::default();
    // After an update's relaunch made behind another app, the app starts
    // without taking focus from it (relaunch.rs).
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(relaunch::takes_focus());
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // observatory:// links: an agent handing a task to another project.
        .plugin(tauri_plugin_deep_link::init())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                board::window_gone(tauri::Manager::app_handle(window), window.label());
                thread_window::window_gone(tauri::Manager::app_handle(window), window.label());
            }
            // Quick entry hides when you click into another app (S99).
            if quick_entry::hides_on(window.label(), event) {
                let _ = window.hide();
            }
            window_place::on_event(window, event);
            page_fit::on_event(window, event);
        })
        .setup(|app| {
            main_window(app.handle())?;
            tray::install(app.handle())?;
            control::start(app.handle());
            // Session health (health/): the meter for every thread, and,
            // unless a serve runs for this daemon, idle compaction and
            // auto-continue.
            health::global().subscribe(std::sync::Arc::new(app.handle().clone()));
            tauri::async_runtime::spawn(health::watch::run(health::lease::Role::App));
            // Each project's main branch, kept up to date (sync/).
            sync::global().subscribe(std::sync::Arc::new(app.handle().clone()));
            tauri::async_runtime::spawn(sync::watch::run());
            // Scheduled tasks (schedules/): their runs, unless a serve runs
            // for this daemon, and the page hears when they change.
            schedules::global().subscribe(std::sync::Arc::new(app.handle().clone()));
            tauri::async_runtime::spawn(schedules::watch::run(health::lease::Role::App));
            // n8n's pipelines (n8n/): read on a clock, sent to the page.
            n8n::global().subscribe(std::sync::Arc::new(app.handle().clone()));
            tauri::async_runtime::spawn(n8n::poll::run());
            // Permissions are this app's to apply while it runs, not a
            // serve's (permission_serve.rs).
            permission_serve::mark_app();
            // The phone's server, when it runs an older build than this app.
            phone_serve::take_over_on_start();
            // Where this machine's threads start threads on other machines.
            tauri::async_runtime::spawn(spawn_on::run_endpoint());
            // Threads on this machine working together: their mail (team/).
            tauri::async_runtime::spawn(team::watch::run(health::lease::Role::App));
            // Merged worktrees clean themselves up (autoclean/), unless a
            // serve does it here.
            tauri::async_runtime::spawn(autoclean::watch::run(health::lease::Role::App));
            // What becomes of each task here, for Metrics (outcomes/), unless
            // a serve notes it.
            tauri::async_runtime::spawn(outcomes::watch::run(health::lease::Role::App));
            // The weekly review (week/), unless a serve does it.
            tauri::async_runtime::spawn(week::watch::run(health::lease::Role::App));
            Ok(())
        })
        .manage(window_place::Keeper::default())
        .manage(daemon::Links::default())
        .manage(usage::UsageState::default())
        .manage(limits::shared().clone())
        .manage(activity::ActivityState::default())
        .manage(thread_edits::EditsState::default())
        .manage(turns::TurnsState::default())
        .manage(transcript::TranscriptState::default())
        .manage(transcript::SubagentState::default())
        .manage(preview::PreviewScope::default())
        .manage(browser_logs::BrowserState::default())
        .manage(files::FilesState::default())
        .manage(file_watch::Watches::<notify::RecommendedWatcher>::default())
        .manage(control::ControlState::default())
        .register_uri_scheme_protocol("preview", preview::serve)
        .invoke_handler(tauri::generate_handler![
            scope_guard::scopes_sync,
            traffic::traffic_read,
            team::team_read,
            traffic::traffic_write,
            decisions_away::decisions_put_away,
            origins::thread_origins,
            lead_hand::lead_hand_state,
            lead_hand::lead_hand_set,
            lead_hand::lead_hand_note,
            lead_record::lead_record_read,
            lead_record::lead_record_write,
            permission_hooks::permissions_sync,
            permission_log::permission_log,
            trust::trust_folder,
            status_hooks::status_hooks_sync,
            status_hooks::status_hook_events,
            cleanup::cleanup_check,
            load::machine_load,
            load::sweep::worktree_sweep,
            drafting::draft_context,
            drafting::draft_text,
            pick_shot::pick_shot,
            mockup::mockup_open,
            mockup::mockup_place,
            mockup::mockup_poll,
            mockup::mockup_pins,
            board::open_board,
            thread_window::open_thread_window,
            quick_entry::quick_entry,
            machine_window::machine_check,
            machine_window::open_machine,
            machine_pair::pair_machine,
            machine_pair::machine_hello,
            machine_pair::machine_token,
            machine_send::send_file_over,
            machine_pair::forget_machine,
            phone_serve::phone_serve_status,
            phone_serve::phone_serve_set,
            phone_serve::phone_pair_offer,
            phone_serve::phone_devices,
            phone_serve::phone_revoke,
            metrics::metrics_append,
            metrics::metrics_summary,
            metrics::metrics_off,
            metrics::trend::metrics_trend,
            metrics::metrics_alerts,
            metrics::metrics_alert_away,
            week::metrics_week,
            workspace_hooks::workspace_hook,
            shared_files::shared_file_check,
            shared_files::shared_files_suggest,
            shared_files::shared_files_apply,
            daemon::connect,
            daemon::send,
            daemon::send_input,
            daemon::start_daemon,
            stale::stale_daemon,
            stale::restart_daemon,
            daemon::read_settings,
            daemon::read_presets,
            daemon::debug_log,
            daemon::inspect_folder,
            project_add::clone_start,
            project_add::clone_poll,
            project_add::clone_cancel,
            project_add::create_project,
            claude_models::claude_models,
            codex_models::codex_models,
            project_add::scan_repos,
            cards::read_card_sources,
            router::route_list,
            router::tag_threads,
            router::triage_threads,
            suggest::suggest_prompts,
            router::score_ideas,
            agent_cli::agent_cli_versions,
            agents_installed::agents_installed,
            agent_cli::agent_cli_update,
            review::review_state,
            review::run_checks,
            review::review_task,
            review_record::review_record_read,
            review_record::review_record_write,
            review_record::review_records,
            git::git_status,
            git::git_diff,
            git::delete_branch,
            git::local_branches,
            git::git_push_ff,
            gh::gh_pr,
            gh::gh_pr_create,
            gh::gh_pr_merge,
            gh::gh_pr_ready,
            gh::gh_pr_states,
            gh::review::gh_pr_comments,
            gh::copies::gh_copies,
            gh::landed::gh_worktree_landed,
            gh::lead::gh_repo_pr,
            gh::lead::gh_repo_pr_merge,
            gh::review::gh_pr_auto_merge,
            gh::review::gh_pr_cancel_merge,
            gh::review::gh_pr_enqueue,
            gh::review::gh_pr_resolve_threads,
            gh::panel::gh_pr_threads,
            gh::panel::gh_pr_reply,
            gh::panel::gh_run_log,
            gh::issues::gh_issue_find,
            gh::issues::gh_issue_detail,
            gh::issues::gh_repo_slug,
            serve::clone::git_origin,
            n8n::n8n_connect,
            n8n::n8n_instances,
            n8n::n8n_remove,
            n8n::n8n_snapshot,
            n8n::n8n_watch,
            n8n::n8n_refresh,
            n8n::actions::n8n_retry,
            n8n::actions::n8n_run,
            n8n::actions::n8n_set_on,
            start_points::origin_branches,
            start_points::gh_open_prs,
            state_commands::usage_report,
            state_commands::usage_since,
            state_commands::plan_limits,
            health::thread_context,
            health::threads_health,
            health::thread_health,
            health::session_health_settings,
            health::set_session_health,
            health::set_thread_health,
            health::open_limit_menu,
            sync::sync_project,
            sync::sync_status,
            sync::set_main_sync,
            sync::sync_move_commits,
            sync::sync_undo_move,
            autoclean::autoclean_state,
            autoclean::autoclean_set,
            autoclean::autoclean_rules,
            autoclean::autoclean_note,
            schedules::schedules_list,
            schedules::schedules_save,
            schedules::schedules_pause,
            schedules::schedules_run_now,
            schedules::schedules_delete,
            uselog::append_use_log,
            uselog::use_log_path,
            uselog::clear_use_log,
            moments::save_moment,
            moments::annotate_moment,
            moments::moment_screenshot,
            moments::moments_dir,
            moments::moment_bundle,
            moments::receive_moment,
            attach::attach_save,
            attach::attach_screenshot,
            attach::pasted_paths,
            pastes::paste_save,
            pastes::paste_read,
            control::control_reply,
            notes::save_note,
            serving::local_ports_open,
            awake::keep_awake,
            state_commands::activity_report,
            state_commands::stop_process,
            automations::automations_report,
            automations::automations_kickstart,
            automations::automations_status,
            automations::automations_log_preview,
            state_commands::thread_edits,
            state_commands::thread_turn,
            state_commands::thread_transcript,
            screen_history::screen_history,
            codex_find::codex_session_for,
            gemini_find::gemini_session_for,
            state_commands::thread_log_path,
            state_commands::subagent_transcript,
            step_output::step_output,
            reader_extras::reader_files,
            reader_extras::reader_skills,
            link_preview::link_preview,
            settings::write_setting,
            settings::write_project_setting,
            settings::read_desktop_prefs,
            settings::write_desktop_prefs,
            relaunch::save_relaunch_checkpoint,
            relaunch::take_relaunch_checkpoint,
            relaunch::drop_relaunch_checkpoint,
            settings::open_worktree,
            spawns::spawn_log_tail,
            nebula_setup::nebula_status,
            nebula_setup::install_nebula,
            relocate::missing_dirs,
            preview::resolve_paths,
            state_commands::open_preview,
            state_commands::read_preview_text,
            preview::read_preview_bytes,
            preview::preview_modified,
            browser::browser_open,
            browser::browser_place,
            browser::browser_go,
            browser::browser_navigate,
            browser::browser_zoom,
            browser::browser_close,
            browser::browser_find,
            browser::browser_poll,
            browser::browser_logs,
            browser::browser_clear_logs,
            browser::browser_comment,
            browser::browser_design,
            snapshot::snapshot,
            markup::save_markup,
            state_commands::quick_open,
            state_commands::all_files,
            files::search_files,
            convo_search::search_conversations,
            convo_search::index::conversation_index_status,
            convo_search::index::set_conversation_index,
            files::list_dir,
            files::file_statuses,
            file_watch::watch_files,
            file_watch::unwatch_files,
            relocate::carry_project_state,
            icons::read_icon,
            icons::project_logo,
            icons::project_images,
            title::suggest_title,
            tray::update_tray,
            dock::set_dock_icon,
            editor::list_editors,
            editor::open_in_editor,
            open_in_app::open_in_app,
            show_main_window,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Clicking the dock icon brings back a window closed to the menu bar.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                tray::show_main(app);
            }
            if let tauri::RunEvent::Exit = event {
                window_place::save(app);
            }
        });
}
