//! The app's commands, by name, for a web client: each calls the same
//! function its `#[tauri::command]` does, with the arguments the webview's
//! `invoke` sends (camelCase, as Tauri reads them).
//!
//! Commands that need the Mac app's window answer that they aren't on the
//! web. The ones that run the app's brain on their own (syncing hooks into
//! checkouts, the router) wait for S43, which moves the brain here.

use super::Session;
use crate::{
    cards, cleanup, daemon, drafting, files, gh, git, icons, link_preview, nebula_setup, notes,
    preview, reader_extras, relocate, router, serving, settings, shared_files, spawns, stale,
    status_hooks, suggest, title, traffic, trust, uselog, workspace_hooks,
};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

pub type Reply = Result<Value, Value>;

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

pub(super) fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, Value> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Value::Null))
        .map_err(|e| Value::String(format!("Bad argument {name}: {e}")))
}

fn ok<T: Serialize>(value: T) -> Reply {
    serde_json::to_value(value).map_err(|e| Value::String(e.to_string()))
}

pub(super) fn res<T: Serialize, E: Serialize>(result: Result<T, E>) -> Reply {
    match result {
        Ok(v) => ok(v),
        Err(e) => Err(serde_json::to_value(e).unwrap_or(Value::Null)),
    }
}

pub async fn call(cmd: &str, a: &Value, s: &Session) -> Reply {
    // This machine's n8n, for the phone (S148, n8n.rs).
    if let Some(reply) = super::n8n::call(cmd, a, s.n8n).await {
        return reply;
    }
    // The check before done, for the threads that run here (review.rs).
    if let Some(reply) = super::review::call(cmd, a).await {
        return reply;
    }
    let shared = super::shared();
    match cmd {
        // Kept alive by the page, so a dead connection shows quickly.
        "ping" => ok("pong"),
        "app_version" => ok(env!("CARGO_PKG_VERSION")),
        // The other machines' pages, for the machine switch (machines.rs).
        "machines" => ok(super::machines::get()),
        // Whether the reply box offers the mic (transcribe.rs).
        "dictation" => ok(super::transcribe::available()),
        "home_dir" => res(dirs::home_dir().ok_or("no home folder")),

        // The daemon connection: one per web client, as each app window has one.
        "connect" => {
            let replace = arg::<Option<bool>>(a, "replace")?.unwrap_or(false);
            res(daemon::open(s.sink.clone(), &s.daemon, replace).await)
        }
        "send" => res(daemon::send_to(&s.daemon, arg(a, "request")?).await),
        "send_input" => res(daemon::input_to(&s.daemon, arg(a, "session")?, arg(a, "data")?).await),
        // A message that waits here for its photos and videos (held.rs).
        "hold_message" => res(super::held::hold(arg(a, "message")?)),
        "held_messages" => ok(super::held::status(arg(a, "ids")?)),
        "cancel_held_message" => res(super::held::cancel(arg(a, "id")?)),
        "start_daemon" => res(daemon::start_daemon().await),
        "stale_daemon" => ok(stale::stale_daemon()),
        "restart_daemon" => res(stale::restart_daemon(arg(a, "pid")?).await),
        "nebula_status" => ok(nebula_setup::nebula_status().await),
        "read_settings" => res(super::agents::read_settings().await),
        "read_presets" => ok(daemon::read_presets()),
        "debug_log" => {
            daemon::debug_log(arg(a, "msg")?);
            ok(())
        }
        "inspect_folder" => ok(daemon::inspect_folder(arg(a, "path")?)),
        "list_folders" => res(super::folders::list_folders(arg(a, "path")?)),
        // The phone's Clone from URL (clone.rs).
        "git_clone" => res(super::clone::git_clone(arg(a, "url")?, arg(a, "parent")?).await),
        // Add a project's clone, new project and folder of repos (project_add/).
        "clone_start" => {
            ok(
                crate::project_add::clone_start(arg(a, "url")?, arg(a, "parent")?, arg(a, "name")?)
                    .await,
            )
        }
        "clone_poll" => res(crate::project_add::clone_poll(arg(a, "id")?).await),
        "clone_cancel" => {
            crate::project_add::clone_cancel(arg(a, "id")?).await;
            ok(())
        }
        "create_project" => {
            res(crate::project_add::create_project(arg(a, "parent")?, arg(a, "name")?).await)
        }
        "claude_models" => ok(crate::claude_models::claude_models().await),
        "codex_models" => ok(crate::codex_models::codex_models()),
        "scan_repos" => res(crate::project_add::scan_repos(arg(a, "path")?).await),
        // Where a checkout was cloned from, for grouping a project's machines.
        "git_origin" => ok(super::clone::git_origin(arg(a, "path")?).await),

        // All a thread's terminal still holds (screenKept.ts).
        "screen_history" => {
            res(crate::screen_history::screen_history(arg(a, "session")?, arg(a, "end")?).await)
        }

        // The Read view.
        "thread_transcript" => res(crate::transcript::thread_transcript(
            arg(a, "session")?,
            arg(a, "from")?,
            arg(a, "kind")?,
            // The phone's Decisions: the newest few messages (transcript.rs).
            arg(a, "last")?,
            arg(a, "talk")?,
            &shared.transcript,
        )
        .await),
        // A Codex thread nebula has no session id for (codex_find.rs).
        "codex_session_for" => res(crate::codex_find::codex_session_for(
            arg(a, "cwd")?,
            arg(a, "since")?,
            arg(a, "taken")?,
            arg(a, "agent")?,
            arg(a, "current")?,
        )
        .await),
        "step_output" => res(crate::step_output::step_output(
            arg(a, "session")?,
            arg(a, "kind")?,
            arg(a, "id")?,
            arg(a, "call")?,
            arg(a, "agent")?,
        )
        .await),
        "subagent_transcript" => res(crate::transcript::subagent_transcript(
            arg(a, "session")?,
            arg(a, "call")?,
            arg(a, "agent")?,
            arg(a, "from")?,
            &shared.subagents,
        )
        .await),
        "thread_log_path" => ok(crate::thread_edits::thread_log_path(
            arg(a, "session")?,
            arg(a, "kind")?,
        )),
        "thread_turn" => {
            res(crate::turns::thread_turn(arg(a, "session")?, arg(a, "kind")?, &shared.turns).await)
        }
        "thread_edits" => {
            res(crate::thread_edits::thread_edits(arg(a, "sessions")?, &shared.edits).await)
        }
        "reader_files" => res(reader_extras::reader_files(arg(a, "root")?).await),
        // A long paste in the phone's reply box, saved here as a file (pastes.rs).
        "paste_save" => res(crate::pastes::paste_save(
            arg(a, "thread")?,
            arg(a, "text")?,
        )),
        "paste_read" => res(crate::pastes::paste_read(arg(a, "path")?, arg(a, "max")?)),
        // A moment marked on the Mac, for a task started here on it (moments.rs).
        "receive_moment" => res(crate::moments::receive_moment(
            arg(a, "name")?,
            arg(a, "files")?,
        )),
        "reader_skills" => res(reader_extras::reader_skills(arg(a, "root")?).await),
        "link_preview" => ok(link_preview::link_preview(arg(a, "url")?).await),
        "resolve_paths" => ok(preview::resolve_paths(
            arg(a, "candidates")?,
            arg(a, "cwd")?,
        )),
        "open_preview" => res(preview::open_preview(arg(a, "path")?, &shared.preview)),
        "read_preview_text" => res(preview::read_preview_text(arg(a, "path")?, &shared.preview)),
        "preview_modified" => ok(preview::preview_modified(arg(a, "paths")?)),
        // A changed picture as git had it, for the phone's Before / After (before.rs).
        "git_file_before" => {
            res(
                super::before::git_file_before(arg(a, "path")?, arg(a, "rev")?, &shared.preview)
                    .await,
            )
        }
        "missing_dirs" => ok(relocate::missing_dirs(arg(a, "paths")?)),
        "carry_project_state" => res(relocate::carry_project_state(
            arg(a, "repo")?,
            arg(a, "moves")?,
        )),
        "save_note" => res(notes::save_note(arg(a, "name")?, arg(a, "text")?)),
        "suggest_prompts" => res(suggest::suggest_prompts(
            arg(a, "prompt")?,
            arg(a, "kind")?,
            arg(a, "session")?,
            arg(a, "folder")?,
        )
        .await),
        "score_ideas" => res(router::score_ideas(arg(a, "prompt")?).await),

        // Git and pull requests on a thread's checkout.
        "git_status" => res(git::git_status(arg(a, "path")?, arg(a, "base")?).await),
        "git_diff" => res(git::git_diff(arg(a, "path")?, arg(a, "base")?).await),
        "local_branches" => res(git::local_branches(arg(a, "repo")?).await),
        "delete_branch" => res(git::delete_branch(
            arg(a, "repo")?,
            arg(a, "branch")?,
            arg(a, "force")?,
            arg(a, "at")?,
        )
        .await),
        "git_push_ff" => res(git::git_push_ff(arg(a, "path")?, arg(a, "main")?).await),
        "gh_pr" => ok(gh::gh_pr(arg(a, "path")?, arg(a, "pr")?).await),
        "gh_pr_states" => res(gh::gh_pr_states(arg(a, "path")?, arg(a, "numbers")?).await),
        "gh_pr_create" => res(gh::gh_pr_create(
            arg(a, "path")?,
            arg(a, "draft")?,
            arg(a, "title")?,
            arg(a, "body")?,
        )
        .await),
        "gh_pr_ready" => res(gh::gh_pr_ready(arg(a, "path")?, arg(a, "number")?).await),
        "gh_pr_merge" => {
            res(gh::gh_pr_merge(arg(a, "path")?, arg(a, "number")?, arg(a, "head")?).await)
        }
        "gh_copies" => res(gh::copies::gh_copies(arg(a, "path")?, arg(a, "commits")?).await),
        "gh_worktree_landed" => res(gh::landed::gh_worktree_landed(arg(a, "path")?).await),
        "gh_repo_pr" => res(gh::lead::gh_repo_pr(arg(a, "path")?, arg(a, "number")?).await),
        "gh_repo_pr_merge" => {
            res(
                gh::lead::gh_repo_pr_merge(arg(a, "path")?, arg(a, "number")?, arg(a, "head")?)
                    .await,
            )
        }
        "gh_pr_auto_merge" => res(gh::review::gh_pr_auto_merge(
            arg(a, "path")?,
            arg(a, "url")?,
            arg(a, "number")?,
            arg(a, "id")?,
            arg(a, "head")?,
            arg(a, "queue")?,
        )
        .await),
        "gh_pr_enqueue" => res(gh::review::gh_pr_enqueue(
            arg(a, "path")?,
            arg(a, "url")?,
            arg(a, "id")?,
            arg(a, "head")?,
        )
        .await),
        "gh_pr_cancel_merge" => res(gh::review::gh_pr_cancel_merge(
            arg(a, "path")?,
            arg(a, "url")?,
            arg(a, "number")?,
            arg(a, "queued")?,
        )
        .await),
        "gh_pr_resolve_threads" => {
            res(
                gh::review::gh_pr_resolve_threads(arg(a, "path")?, arg(a, "url")?, arg(a, "ids")?)
                    .await,
            )
        }
        "gh_pr_threads" => {
            res(gh::panel::gh_pr_threads(arg(a, "path")?, arg(a, "url")?, arg(a, "number")?).await)
        }
        "gh_pr_reply" => res(gh::panel::gh_pr_reply(
            arg(a, "path")?,
            arg(a, "url")?,
            arg(a, "thread")?,
            arg(a, "body")?,
        )
        .await),
        "gh_run_log" => res(gh::panel::gh_run_log(
            arg(a, "path")?,
            arg(a, "repo")?,
            arg(a, "run")?,
            arg(a, "job")?,
        )
        .await),
        "gh_issue_find" => res(gh::issues::gh_issue_find(arg(a, "path")?, arg(a, "query")?).await),
        "gh_issue_detail" => {
            res(gh::issues::gh_issue_detail(arg(a, "path")?, arg(a, "url")?, arg(a, "kind")?).await)
        }
        "gh_repo_slug" => ok(gh::issues::gh_repo_slug(arg(a, "path")?).await),

        // Settings: nebula's, and this server's own desktop.json.
        "read_desktop_prefs" => ok(settings::read_desktop_prefs()),
        // Which threads are leads, for the phone's project chats (leads.rs).
        "lead_roster" => ok(super::leads::lead_roster()),
        // Who started which thread, and which you wrote to (origins.rs).
        "thread_origins" => res(crate::origins::thread_origins(arg(a, "threads")?).await),
        // Decisions put away on the threads here (decisions_away.rs).
        "decisions_away" => ok(crate::decisions_away::list()),
        "decisions_put_away" => res(crate::decisions_away::decisions_put_away(
            None,
            arg(a, "keys")?,
            arg(a, "back")?,
        )),
        // What was carried out for a lead that runs here, for the app on
        // another machine (lead_record.rs).
        // Who acts for the leads here, with every app closed too (lead_hand/).
        "lead_hand_state" => res(crate::lead_hand::lead_hand_state(None)),
        "lead_hand_set" => res(crate::lead_hand::lead_hand_set(arg(a, "on")?)),
        "lead_hand_note" => res(crate::lead_hand::lead_hand_note(arg(a, "note")?)),
        "lead_record_read" => res(crate::lead_record::lead_record_read(arg(a, "lead")?).await),
        "lead_record_write" => res(crate::lead_record::lead_record_write(
            arg(a, "lead")?,
            arg(a, "rev")?,
            arg(a, "record")?,
        )
        .await),
        // What a lead's REPORT handed over, sent by its machine itself.
        "traffic_write" => res(crate::traffic::traffic_write(
            arg(a, "from")?,
            arg(a, "to")?,
            arg(a, "kind")?,
            arg(a, "text")?,
        )),
        "write_desktop_prefs" => res(settings::write_desktop_prefs(
            arg(a, "prefs")?,
            arg(a, "removed")?,
        )),
        "write_setting" => res(settings::write_setting(arg(a, "key")?, arg(a, "value")?)),
        "write_project_setting" => res(settings::write_project_setting(
            arg(a, "repo")?,
            arg(a, "field")?,
            arg(a, "value")?,
        )),

        // Reviewer approves' decisions here, for this machine's projects' pages.
        "permission_log" => res(crate::permission_log::permission_log(
            arg(a, "root")?,
            arg(a, "limit")?,
        )),

        // Starting a task in a new checkout.
        "trust_folder" => {
            res(trust::trust_folder(arg(a, "step")?, arg(a, "folder")?, arg(a, "roots")?).await)
        }
        "workspace_hook" => res(workspace_hooks::workspace_hook(
            arg(a, "kind")?,
            arg(a, "root")?,
            arg(a, "worktree")?,
            arg(a, "name")?,
            arg(a, "command")?,
            arg(a, "orca")?,
        )
        .await),
        "shared_file_check" => res(shared_files::shared_file_check(arg(a, "path")?)),
        "shared_files_suggest" => res(shared_files::shared_files_suggest(arg(a, "root")?).await),
        "shared_files_apply" => res(shared_files::shared_files_apply(
            arg(a, "root")?,
            arg(a, "worktree")?,
            arg(a, "files")?,
        )
        .await),
        "cleanup_check" => ok(cleanup::cleanup_check(
            arg(a, "path")?,
            arg(a, "repo")?,
            arg(a, "auto")?,
            arg(a, "anyLocalFiles")?,
            arg(a, "head")?,
            arg(a, "merged")?,
        )
        .await),
        // What this machine has left, and what finished threads left on it (load/).
        "machine_load" => res(crate::load::machine_load(arg(a, "folders")?).await),
        "worktree_sweep" => res(crate::load::worktree_sweep(arg(a, "sweep")?).await),

        // Files, usage and the rest the views read.
        "quick_open" => res(files::quick_open(
            arg(a, "root")?,
            arg(a, "query")?,
            arg(a, "recent")?,
            arg(a, "limit")?,
            &shared.files,
        )
        .await),
        "all_files" => res(files::all_files(arg(a, "root")?, &shared.files).await),
        "search_files" => res(files::search_files(
            arg(a, "root")?,
            arg(a, "query")?,
            arg(a, "regex")?,
            arg(a, "case")?,
            arg(a, "limit")?,
        )
        .await),
        "search_conversations" => res(crate::convo_search::search_conversations(
            arg(a, "query")?,
            arg(a, "scope")?,
            arg(a, "limit")?,
        )
        .await),
        "conversation_index_status" => {
            res(crate::convo_search::index::conversation_index_status().await)
        }
        "set_conversation_index" => {
            res(crate::convo_search::index::set_conversation_index(arg(a, "on")?).await)
        }
        "list_dir" => res(files::list_dir(arg(a, "root")?, arg(a, "dir")?).await),
        "file_statuses" => res(files::file_statuses(arg(a, "root")?).await),
        "usage_report" => res(crate::usage::usage_report(arg(a, "days")?, &shared.usage).await),
        "usage_since" => res(crate::usage::usage_since(arg(a, "from")?, &shared.usage).await),
        "plan_limits" => res(crate::limits::plan_limits(
            arg::<Option<bool>>(a, "refresh")?.unwrap_or(false),
            crate::limits::shared(),
        )
        .await),
        // Session health (S85): the context meter, idle compaction and
        // auto-continue (health/).
        "thread_context" => ok(crate::health::thread_context(arg(a, "agent")?)),
        "threads_health" => ok(crate::health::threads_health(arg(a, "agents")?)),
        "thread_health" => ok(crate::health::thread_health(arg(a, "agent")?)),
        "session_health_settings" => ok(crate::health::session_health_settings()),
        "set_session_health" => res(crate::health::set_session_health(
            arg(a, "idleCompaction")?,
            arg(a, "autoContinue")?,
        )),
        "set_thread_health" => res(crate::health::set_thread_health(
            arg(a, "agent")?,
            arg(a, "noCompact")?,
            arg(a, "noContinue")?,
        )),
        "open_limit_menu" => {
            res(crate::health::open_limit_menu(arg(a, "agent")?, arg(a, "look")?).await)
        }
        // Keeping each project's main branch up to date (S87, sync/).
        "sync_project" => res(crate::sync::sync_project(arg(a, "repo")?, arg(a, "why")?).await),
        "sync_status" => ok(crate::sync::sync_status(arg(a, "repos")?)),
        "set_main_sync" => res(crate::sync::set_main_sync(
            arg(a, "on")?,
            arg(a, "repo")?,
            arg(a, "mode")?,
        )),
        "sync_move_commits" => res(crate::sync::sync_move_commits(arg(a, "repo")?).await),
        "sync_undo_move" => {
            res(crate::sync::sync_undo_move(arg(a, "repo")?, arg(a, "matched")?).await)
        }
        // The assistant (S97, assistant/).
        "assistant_status" => ok(crate::assistant::status()),
        "assistant_note_machines" => {
            let machines: Vec<crate::assistant::context::Machine> = arg(a, "machines")?;
            let before = crate::assistant::others::note_machines(machines.clone());
            // What finished there since goes into the next check-in (S98).
            super::brief::noted(&before, &machines);
            ok(true)
        }
        // An app it can move: that it's here, what it sends it, what it did (S175).
        "assistant_app" => ok(crate::assistant::drive::note(arg(a, "note")?, &s.sink)),
        // The morning brief (S98), for the phone's card.
        "read_brief" => ok(super::brief::read_brief()),
        // Merged worktrees cleaning themselves up (S160, autoclean/).
        "autoclean_state" => res(crate::autoclean::autoclean_state()),
        "autoclean_set" => res(crate::autoclean::autoclean_set(arg(a, "on")?)),
        "autoclean_rules" => res(crate::autoclean::autoclean_rules(
            arg(a, "rules")?,
            arg(a, "reviewed")?,
        )),
        "autoclean_note" => res(crate::autoclean::autoclean_note(arg(a, "note")?)),
        // Scheduled tasks (S93, schedules/).
        "schedules_list" => ok(crate::schedules::schedules_list()),
        "schedules_save" => res(crate::schedules::schedules_save(arg(a, "task")?)),
        "schedules_pause" => res(crate::schedules::schedules_pause(
            arg(a, "id")?,
            arg(a, "paused")?,
        )),
        "schedules_run_now" => res(crate::schedules::schedules_run_now(arg(a, "id")?)),
        "schedules_delete" => res(crate::schedules::schedules_delete(arg(a, "id")?)),
        "activity_report" => res(crate::activity::activity_report(
            arg(a, "roots")?,
            arg(a, "sessions")?,
            &shared.activity,
        )
        .await),
        "stop_process" => res(crate::activity::stop_process(
            arg(a, "target")?,
            arg(a, "action")?,
            &shared.activity,
        )
        .await),
        "status_hook_events" => ok(status_hooks::status_hook_events(arg(a, "offset")?).await),
        "spawn_log_tail" => res(spawns::spawn_log_tail(arg(a, "lines")?).await),
        "team_read" => res(crate::team::team_read(arg(a, "agent")?).await),
        "traffic_read" => ok(traffic::traffic_read(arg(a, "limit")?)),
        "local_ports_open" => ok(serving::local_ports_open(arg(a, "ports")?).await),
        // Another machine's app asking about a dev server here (runs.ts).
        "ports_reach" => ok(serving::ports_reach(arg(a, "ports")?).await),
        "project_logo" => ok(icons::project_logo(arg(a, "repo")?)),
        "project_logo_small" => ok(icons::project_logo_small(arg(a, "repo")?)),
        "project_images" => ok(icons::project_images(arg(a, "repo")?).await),
        "read_icon" => res(icons::read_icon(arg(a, "path")?)),
        "read_card_sources" => res(cards::read_card_sources(arg(a, "path")?).await),
        "draft_text" => res(drafting::draft_text(arg(a, "path")?, arg(a, "prompt")?).await),
        "draft_context" => {
            res(drafting::draft_context(arg(a, "path")?, arg(a, "kind")?, arg(a, "base")?).await)
        }
        "suggest_title" => res(title::suggest_title(arg(a, "prompts")?, arg(a, "output")?).await),
        "append_use_log" => res(uselog::append_use_log(arg(a, "events")?)),
        "use_log_path" => res(uselog::use_log_path()),
        "clear_use_log" => res(uselog::clear_use_log()),
        // Workflow metrics (S79): the phone's and the web build's, kept here.
        "metrics_append" => res(super::metrics::append(&crate::metrics::default_dir()?, a)),
        "metrics_alerts" => res(super::metrics::alerts(&crate::metrics::default_dir()?)),
        "metrics_alert_away" => res(super::metrics::alert_away(
            &crate::metrics::default_dir()?,
            a,
        )),
        "metrics_week" => res(super::metrics::week(
            &crate::metrics::default_dir()?,
            a.get("body").filter(|b| !b.is_null()),
        )),
        "metrics_summary" => res(super::metrics::summary(
            &crate::metrics::default_dir()?,
            arg::<Option<i64>>(a, "days")?.unwrap_or(7),
            arg(a, "app")?,
            arg(a, "machine")?,
        )),

        _ => Err(not_here(cmd)),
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

    #[test]
    fn arguments_are_read_by_their_webview_names() {
        let args = serde_json::json!({ "anyLocalFiles": true, "base": null });
        assert_eq!(arg::<bool>(&args, "anyLocalFiles"), Ok(true));
        assert_eq!(arg::<Option<String>>(&args, "base"), Ok(None));
        assert_eq!(arg::<Option<String>>(&args, "missing"), Ok(None));
        assert!(arg::<bool>(&args, "missing").is_err());
    }
}
