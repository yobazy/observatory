//! The commands that read or keep state between calls (the Read view's
//! transcripts and turns, usage, quick open, previews, activity), as thin
//! wrappers. What each does is in its own module, over a plain `&State`, so
//! `observatory serve` (serve/) runs the same code with state of its own.

use crate::activity::{self, ActivityReport, ActivityState};
use crate::files::{self, FilesState, Match};
use crate::limits::{self, LimitsState, Report};
use crate::preview::{self, PreviewFile, PreviewScope};
use crate::thread_edits::{self, Edit, EditsState};
use crate::transcript::{self, SubagentState, Transcript, TranscriptState};
use crate::turns::{self, Turn, TurnsState};
use crate::usage::{self, Spend, SpendFrom, UsageReport, UsageState};
use std::collections::HashMap;
use tauri::State;

#[tauri::command]
pub async fn thread_transcript(
    session: String,
    from: Option<u64>,
    kind: Option<String>,
    last: Option<u64>,
    talk: Option<bool>,
    state: State<'_, TranscriptState>,
) -> Result<Option<Transcript>, String> {
    transcript::thread_transcript(session, from, kind, last, talk, &state).await
}

#[tauri::command]
pub async fn subagent_transcript(
    session: String,
    call: String,
    agent: Option<String>,
    from: Option<u64>,
    state: State<'_, SubagentState>,
) -> Result<Option<Transcript>, String> {
    transcript::subagent_transcript(session, call, agent, from, &state).await
}

/// Where a thread's own log is, for "Continue with…" to name it.
#[tauri::command]
pub async fn thread_log_path(session: String, kind: Option<String>) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || thread_edits::thread_log_path(session, kind))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
pub async fn thread_turn(
    session: String,
    kind: Option<String>,
    state: State<'_, TurnsState>,
) -> Result<Option<Turn>, String> {
    turns::thread_turn(session, kind, &state).await
}

#[tauri::command]
pub async fn thread_edits(
    sessions: Vec<String>,
    state: State<'_, EditsState>,
) -> Result<HashMap<String, Vec<Edit>>, String> {
    thread_edits::thread_edits(sessions, &state).await
}

#[tauri::command]
pub async fn usage_report(days: u32, state: State<'_, UsageState>) -> Result<UsageReport, String> {
    usage::usage_report(days, &state).await
}

/// The plans' usage limits for the bottom bar (limits/).
#[tauri::command]
pub async fn plan_limits(refresh: bool, state: State<'_, LimitsState>) -> Result<Report, String> {
    limits::plan_limits(refresh, &state).await
}

#[tauri::command]
pub async fn usage_since(
    from: Vec<SpendFrom>,
    state: State<'_, UsageState>,
) -> Result<Vec<Spend>, String> {
    usage::usage_since(from, &state).await
}

#[tauri::command]
pub async fn quick_open(
    root: String,
    query: String,
    recent: Vec<String>,
    limit: Option<usize>,
    state: State<'_, FilesState>,
) -> Result<Vec<Match>, String> {
    files::quick_open(root, query, recent, limit, &state).await
}

#[tauri::command]
pub async fn all_files(root: String, state: State<'_, FilesState>) -> Result<Vec<String>, String> {
    files::all_files(root, &state).await
}

#[tauri::command]
pub fn open_preview(path: String, scope: State<'_, PreviewScope>) -> Result<PreviewFile, String> {
    preview::open_preview(path, &scope)
}

#[tauri::command]
pub fn read_preview_text(path: String, scope: State<'_, PreviewScope>) -> Result<String, String> {
    preview::read_preview_text(path, &scope)
}

#[tauri::command]
pub async fn activity_report(
    roots: Vec<String>,
    sessions: HashMap<u32, String>,
    state: State<'_, ActivityState>,
) -> Result<ActivityReport, String> {
    activity::activity_report(roots, sessions, &state).await
}

#[tauri::command]
pub async fn stop_process(
    target: activity::Target,
    action: activity::Action,
    state: State<'_, ActivityState>,
) -> Result<(), String> {
    activity::stop_process(target, action, &state).await
}
