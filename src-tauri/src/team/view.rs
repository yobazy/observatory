//! The app's side: a thread's team and their messages, for the roster above
//! its reply box.

use super::store::{Link, Message, Store};
use serde::Serialize;
use std::collections::BTreeSet;

/// The most messages the app is given.
const SHOWN: i64 = 200;

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    /// Everyone in it but the thread asked about.
    pub members: Vec<String>,
    pub links: Vec<Link>,
    pub messages: Vec<Message>,
}

/// Everyone `agent` is linked to through who started whom, and anyone it has
/// traded messages with, with what they all said to each other.
pub fn team(store: &Store, agent: &str) -> Result<Team, String> {
    let links = store.links()?;
    let mut ids: BTreeSet<String> = [agent.to_string()].into();
    loop {
        let more: Vec<String> = links
            .iter()
            .filter(|l| ids.contains(&l.worker) != ids.contains(&l.starter))
            .flat_map(|l| [l.worker.clone(), l.starter.clone()])
            .collect();
        if more.is_empty() {
            break;
        }
        ids.extend(more);
    }
    ids.extend(store.correspondents(agent)?);
    if ids.len() == 1 {
        return Ok(Team::default());
    }
    let all: Vec<String> = ids.iter().cloned().collect();
    ids.remove(agent);
    Ok(Team {
        links: links
            .into_iter()
            .filter(|l| all.contains(&l.worker) && all.contains(&l.starter))
            .collect(),
        messages: store.among(&all, SHOWN)?,
        members: ids.into_iter().collect(),
    })
}

#[tauri::command]
pub async fn team_read(agent: String) -> Result<Team, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = super::dir();
        // No mail yet: reading doesn't make the file.
        if !dir.join("mail.db").exists() {
            return Ok(Team::default());
        }
        team(&Store::open(&dir)?, &agent)
    })
    .await
    .map_err(|e| e.to_string())?
}
