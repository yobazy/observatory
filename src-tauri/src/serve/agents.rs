//! nebula's settings as a machine answers them to the phone, the web app and
//! other machines: an agent its Settings › Agents says nothing about is on
//! when its CLI is installed here, as nebula's own picker has it. A machine
//! with no desktop app has no page to turn one on from, and New task there
//! left out agents that work. The file itself stays as it is.

use crate::{agent_cli::on_path, daemon, router::login_path};
use nebula_core::harness;
use serde_json::{json, Value};

/// The agents New task offers (harnesses.ts `HARNESSES`), by their settings stem.
const AGENTS: &[&str] = &["claude", "codex", "cursor", "pi", "muse", "opencode"];

/// `settings` with a switch for each agent they leave unset and `installed`
/// finds: the `harnesses` entry's own when it has one, else on.
fn with_installed(mut settings: Value, installed: impl Fn(&str) -> bool) -> Value {
    let Some(map) = settings.as_object_mut() else {
        return settings;
    };
    for id in AGENTS {
        let key = format!("{id}_enabled");
        if map.get(&key).is_some_and(|v| !v.is_null()) {
            continue;
        }
        let own = map
            .get("harnesses")
            .and_then(|h| h.get(id)?.get("enabled")?.as_bool());
        let on = own.unwrap_or(true)
            && harness::builtin(id).is_some_and(|agent| installed(&agent.program));
        if on || own == Some(false) {
            map.insert(key, json!(on));
        }
    }
    settings
}

/// Off the async threads: the first call asks a login shell for its PATH.
pub async fn read_settings() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        with_installed(daemon::read_settings(), |program| {
            on_path(program, login_path()).is_some()
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A machine with Claude Code, Codex and OpenCode.
    fn on_pc(settings: Value) -> Value {
        with_installed(settings, |p| ["claude", "codex", "opencode"].contains(&p))
    }

    #[test]
    fn an_installed_agent_nothing_is_said_about_is_on() {
        let s = on_pc(json!({ "opencode_enabled": true, "opencode_model": "ollama/x" }));
        assert_eq!(s["codex_enabled"], true);
        assert_eq!(s["opencode_enabled"], true);
        assert_eq!(s["opencode_model"], "ollama/x");
    }

    #[test]
    fn one_that_is_not_installed_stays_unset() {
        let s = on_pc(json!({}));
        assert!(s.get("cursor_enabled").is_none());
        assert!(s.get("pi_enabled").is_none());
    }

    #[test]
    fn one_turned_off_stays_off() {
        assert_eq!(
            on_pc(json!({ "codex_enabled": false }))["codex_enabled"],
            false
        );
        let map = json!({ "harnesses": { "codex": { "enabled": false } } });
        assert_eq!(on_pc(map)["codex_enabled"], false);
    }
}
