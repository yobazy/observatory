//! The notes of the moments you marked. They're in a folder on the machine
//! they were marked on; one that sends its metrics to another sends that one
//! the week's notes too, while the review is on there and never else.

use super::gather::{clip, Moment};
use super::{store, Place, WEEK};
use crate::metrics;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const PATH: &str = "/metrics/week";
/// As many as one review reads, and as much of each.
const MOST: usize = 40;
const CLIP: usize = 400;

fn folder() -> Option<PathBuf> {
    Some(crate::app_dirs::data_dir().ok()?.join("moments"))
}

fn read(dir: &Path) -> Vec<Moment> {
    let folders = std::fs::read_dir(dir).into_iter().flatten().flatten();
    folders
        .filter_map(|d| {
            let text = std::fs::read(d.path().join("moment.json")).ok()?;
            let v: Value = serde_json::from_slice(&text).ok()?;
            let note = v["note"].as_str().filter(|n| !n.trim().is_empty())?;
            Some(Moment {
                at: crate::health::context::parse_ms(v["t"].as_str()?)?,
                note: clip(note, CLIP),
                version: v["version"].as_str().map(Into::into),
            })
        })
        .collect()
}

/// This machine's, and what others sent it.
pub(super) fn all(kept: &store::Kept) -> Vec<Moment> {
    let mut out = folder().map(|d| read(&d)).unwrap_or_default();
    out.extend(kept.moments.iter().cloned());
    // One whose task ran here was copied here as well.
    out.sort_by(|a, b| (a.at, &a.note).cmp(&(b.at, &b.note)));
    out.dedup_by(|a, b| a.at == b.at && a.note == b.note);
    out
}

/// Keep what another machine sent: the last week's, and only while it's on.
pub(super) fn take(at: &Place, sent: &Value, now: i64) -> Result<(), String> {
    let sent: Vec<Moment> =
        serde_json::from_value(sent.clone()).map_err(|e| format!("Those aren't moments: {e}"))?;
    store::change(&at.dir, |k| {
        if !k.settings.on {
            return;
        }
        let of_the_week = |m: &Moment| m.at > now - WEEK && m.at <= now;
        k.moments.retain(of_the_week);
        for m in sent.into_iter().filter(of_the_week) {
            let m = Moment {
                note: clip(&m.note, CLIP),
                version: m.version.map(|v| clip(&v, 20)),
                ..m
            };
            if !k.moments.contains(&m) {
                k.moments.push(m);
            }
        }
        k.moments.sort_by_key(|m| std::cmp::Reverse(m.at));
        k.moments.truncate(MOST);
    })
}

/// Send the week's to `hub`, if the review is on there.
pub(super) fn send(hub: &str, now: i64) -> Result<(), String> {
    let mut all = folder().map(|d| read(&d)).unwrap_or_default();
    all.retain(|m| m.at > now - WEEK);
    if all.is_empty() {
        return Ok(());
    }
    let page = metrics::from_hub(hub, PATH, None)?;
    if page["settings"]["on"].as_bool() != Some(true) {
        return Ok(());
    }
    all.sort_by_key(|m| std::cmp::Reverse(m.at));
    all.truncate(MOST);
    let body = json!({ "do": "moments", "moments": all });
    metrics::from_hub(hub, PATH, Some(&body)).map(drop)
}
