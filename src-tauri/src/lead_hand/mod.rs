//! This machine carries out its project leads' instructions itself, with
//! every app closed (S165). `observatory serve` runs the app's own rules
//! (src/headless/leads.ts, bundled into this binary) in a Node process
//! beside it (host.rs), which reaches nebula, git and GitHub through the
//! same commands a page of the serve does. What an app alone knows it sends
//! here (`lead_hand_note`), and it's kept with the switch (store.rs). Which
//! copy acts for a lead is settled in the lead's own record (lead_record.rs):
//! an app leaves it to this while `lead_hand_state` says it acts.

mod host;
mod store;

#[cfg(test)]
mod tests;

pub(crate) use host::node;
pub use host::run;

use crate::health::lease;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use store::{Note, FRESH_MS};

/// One folder for every build on this machine, as lead_record.rs has it.
fn dir() -> PathBuf {
    crate::app_dirs::installed_config_dir().unwrap_or_else(|_| std::env::temp_dir())
}

fn key() -> String {
    lease::daemon_key(&nebula_core::paths::socket_path())
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Who acts for the leads here, as the apps show it and go by it
/// (leadHand.ts `Hand`).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct State {
    name: String,
    on: bool,
    running: bool,
    leads: Vec<String>,
    levels: BTreeMap<String, i64>,
    since: Option<i64>,
    seen: Option<i64>,
    why: Option<String>,
}

fn state_at(dir: &Path, key: &str, name: String, now: i64) -> State {
    let kept = store::read(&store::path(dir, key));
    let mut g = store::going(dir, key);
    if let Err(e) = &kept {
        // Nothing acts by it until the switch is set again.
        g.why = Some(e.clone());
        g.at = now;
    }
    let on = !kept.is_ok_and(|s| s.off);
    // A clock put back since counts as long ago.
    let fresh = |at: i64| (now - at).abs() < FRESH_MS;
    let running = g.why.is_none() && g.seen.is_some_and(fresh);
    let why = match g.why {
        Some(w) if fresh(g.at) => Some(w),
        _ if running => None,
        // Its serve is there, just switched on.
        _ if fresh(g.at) => Some("it's just starting".into()),
        _ => Some("its server isn't running".into()),
    };
    State {
        name,
        on,
        running,
        leads: g.beat.leads.iter().map(|l| l.id.clone()).collect(),
        levels: g.beat.leads.into_iter().map(|l| (l.id, l.level)).collect(),
        since: g.since,
        seen: g.seen,
        why: why.filter(|_| on),
    }
}

/// `lead` only says which machine to ask (remoteRoute.ts).
#[tauri::command]
pub fn lead_hand_state(lead: Option<String>) -> Result<State, String> {
    let _ = lead;
    Ok(state_at(
        &dir(),
        &key(),
        crate::serve::machines::here(),
        now(),
    ))
}

/// Turn it on or off for this machine.
#[tauri::command]
pub fn lead_hand_set(on: bool) -> Result<State, String> {
    store::switch(&store::path(&dir(), &key()), on)?;
    lead_hand_state(None)
}

/// What an app has to say of the leads here, in place of what it said before.
#[tauri::command]
pub fn lead_hand_note(mut note: Note) -> Result<(), String> {
    if note.client.is_empty() || note.client.len() > 64 {
        return Err("the app didn't say which it is".into());
    }
    note.at = now();
    store::change(&store::path(&dir(), &key()), |s| s.noted(note))
}
