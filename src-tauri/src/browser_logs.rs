//! What the in-app browser's pages said (browser.rs drains them): each tab's
//! console lines, exceptions and failed requests since its page loaded.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

/// How many log entries are kept, oldest dropped first.
const KEEP: usize = 500;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    /// When, in ms since the epoch.
    pub at: u64,
    /// "console", "exception" or "network".
    pub kind: String,
    /// "error", "warn", "info", "log" or "debug".
    pub level: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    /// Where an exception was thrown: `file:line:col`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// What each tab's page said since its last page load, newest last, by the
/// tab's label; a lock so two opens at once don't both make a webview; and
/// the tab in front.
#[derive(Default)]
pub struct BrowserState {
    logs: Mutex<HashMap<String, VecDeque<LogEntry>>>,
    pub opening: tokio::sync::Mutex<()>,
    pub front: Mutex<Option<String>>,
}

impl BrowserState {
    pub fn add(&self, tab: &str, entries: Vec<LogEntry>) {
        let mut all = self.logs.lock().unwrap();
        let logs = all.entry(tab.to_string()).or_default();
        logs.extend(entries);
        let extra = logs.len().saturating_sub(KEEP);
        logs.drain(..extra);
    }

    pub fn list(&self, tab: &str) -> Vec<LogEntry> {
        let all = self.logs.lock().unwrap();
        all.get(tab)
            .map_or_else(Vec::new, |l| l.iter().cloned().collect())
    }

    pub fn clear(&self, tab: &str) {
        self.logs.lock().unwrap().remove(tab);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(level: &str, text: &str) -> LogEntry {
        LogEntry {
            at: 0,
            kind: "console".into(),
            level: level.into(),
            text: text.into(),
            url: None,
            method: None,
            status: None,
            source: None,
        }
    }

    #[test]
    fn the_list_keeps_the_newest() {
        let state = BrowserState::default();
        state.add(
            "browser-1",
            (0..KEEP + 20)
                .map(|i| entry("log", &i.to_string()))
                .collect(),
        );
        let logs = state.list("browser-1");
        assert_eq!(logs.len(), KEEP);
        assert_eq!(logs.first().unwrap().text, "20");
        assert_eq!(logs.last().unwrap().text, (KEEP + 19).to_string());
    }

    #[test]
    fn each_tab_keeps_its_own_list() {
        let state = BrowserState::default();
        state.add("browser-1", vec![entry("error", "one")]);
        state.add("browser-2", vec![entry("error", "two")]);
        state.clear("browser-1");
        assert!(state.list("browser-1").is_empty());
        assert_eq!(state.list("browser-2")[0].text, "two");
    }
}
