//! The models Claude Code offers on this machine, for the model menu
//! (modelCatalog.ts): the latest of each family and the older versions still
//! open to this account. Claude Code is asked for the list its own `/model`
//! picker shows: a `list_models` control request, which makes no API call.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/shared/agent-session/options/model-catalog/claude-model-list-probe.ts

use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const ASK: &str = r#"{"type":"control_request","request_id":"observatory-models","request":{"subtype":"list_models"}}"#;
const ARGS: &[&str] = &[
    "claude",
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--strict-mcp-config",
    "--settings",
    r#"{"disableAllHooks":true}"#,
];
const TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, PartialEq, Serialize)]
pub struct ClaudeModel {
    /// What `--model` and `/model` take: "opus", "claude-opus-5-5".
    pub id: String,
    /// The version it runs: "claude-opus-5-6" for "opus".
    pub resolved: Option<String>,
    pub name: String,
    pub line: String,
    /// The effort levels it takes, lowest first; none when it has no effort.
    pub efforts: Vec<String>,
    /// Behind "More models" in Claude Code's own picker.
    pub older: bool,
}

/// The models in what the CLI printed; none when it isn't a shape this
/// knows. Its "default" row repeats another, and a disabled one can't be run.
fn parse(out: &str) -> Vec<ClaudeModel> {
    let text = |v: &Value| v.as_str().map(str::trim).unwrap_or_default().to_string();
    out.lines()
        .filter_map(|l| serde_json::from_str::<Value>(l.trim()).ok())
        .filter(|v| v["type"] == "control_response")
        .find_map(|v| v["response"]["response"]["models"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter(|m| m["disabled"] != true)
        .filter_map(|m| {
            let id = text(&m["value"]);
            if id.is_empty() || id == "default" {
                return None;
            }
            let name = text(&m["displayName"]);
            let levels = m["supportedEffortLevels"].as_array();
            Some(ClaudeModel {
                resolved: Some(text(&m["resolvedModel"])).filter(|r| !r.is_empty()),
                name: if name.is_empty() { id.clone() } else { name },
                line: text(&m["description"]),
                efforts: levels
                    .into_iter()
                    .flatten()
                    .filter_map(|l| l.as_str().map(String::from))
                    .collect(),
                older: m["overflow"] == true,
                id,
            })
        })
        .collect()
}

/// Claude Code's models here; empty when it isn't installed, or is too old
/// to say.
#[tauri::command]
pub async fn claude_models() -> Vec<ClaudeModel> {
    tauri::async_runtime::spawn_blocking(|| {
        let words: Vec<String> = ARGS.iter().map(|a| a.to_string()).collect();
        let path = crate::router::login_path();
        let dir = std::env::temp_dir();
        crate::router::run(&words, format!("{ASK}\n"), &dir, path, TIMEOUT)
            .map(|out| parse(&out))
            .unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_each_version_once_with_its_efforts_and_skips_what_cant_run() {
        let out = r#"{"type":"system","subtype":"init"}
{"type":"control_response","response":{"subtype":"success","response":{"models":[
{"value":"default","resolvedModel":"claude-opus-5-6","displayName":"Default (recommended)"},
{"value":"opus","resolvedModel":"claude-opus-5-6","displayName":"Opus 5.6","description":"For complex work","supportedEffortLevels":["low","max"]},
{"value":"claude-haiku-4-5-20251001","resolvedModel":"claude-haiku-4-5-20251001","displayName":"Haiku 4.5","overflow":true},
{"value":"cc-update-required-1","displayName":"Next","disabled":true}]}}}"#
            .replace(",\n{", ",{")
            .replace("[\n", "[");
        let haiku = "claude-haiku-4-5-20251001";
        assert_eq!(
            parse(&out),
            vec![
                ClaudeModel {
                    id: "opus".into(),
                    resolved: Some("claude-opus-5-6".into()),
                    name: "Opus 5.6".into(),
                    line: "For complex work".into(),
                    efforts: vec!["low".into(), "max".into()],
                    older: false,
                },
                ClaudeModel {
                    id: haiku.into(),
                    resolved: Some(haiku.into()),
                    name: "Haiku 4.5".into(),
                    line: String::new(),
                    efforts: vec![],
                    older: true,
                },
            ]
        );
        assert_eq!(parse("error: unknown option"), vec![]);
    }
}
