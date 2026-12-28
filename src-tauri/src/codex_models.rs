//! The models Codex offers on this machine, for the model menu
//! (modelCatalog.ts) and so "with Codex Astra" can be started as the model it
//! means (cornerPet.ts). Codex keeps the list in
//! `~/.codex/models_cache.json`, newest first; it's read and never written.

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, PartialEq, Serialize)]
pub struct CodexModel {
    pub slug: String,
    /// As Codex's picker names it: "GPT-6.3-Astra".
    pub name: Option<String>,
    pub line: Option<String>,
    /// The reasoning levels it takes, lowest first.
    pub efforts: Vec<String>,
    /// The one it runs at when nothing asks for another.
    #[serde(rename = "defaultEffort")]
    pub default_effort: Option<String>,
}

/// The models in the cache's text that Codex lists in its own picker; none
/// when it isn't a shape this knows.
fn parse(text: &str) -> Vec<CodexModel> {
    let cache: Value = serde_json::from_str(text).unwrap_or_default();
    let models = cache["models"].as_array().cloned().unwrap_or_default();
    models
        .iter()
        .filter(|m| m["visibility"].as_str().unwrap_or("list") == "list")
        .filter_map(|m| {
            let levels = m["supported_reasoning_levels"].as_array();
            let text = |key: &str| m[key].as_str().map(String::from);
            Some(CodexModel {
                name: text("display_name"),
                line: text("description"),
                default_effort: text("default_reasoning_level"),
                slug: m["slug"].as_str()?.to_string(),
                efforts: levels
                    .into_iter()
                    .flatten()
                    .filter_map(|l| l["effort"].as_str().map(String::from))
                    .collect(),
            })
        })
        .collect()
}

/// Codex's own folder.
pub(crate) fn home() -> Option<std::path::PathBuf> {
    std::env::var_os("CODEX_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".codex")))
}

/// The models listed in Codex's folder `home`.
pub(crate) fn listed(home: &std::path::Path) -> Vec<CodexModel> {
    std::fs::read_to_string(home.join("models_cache.json"))
        .map(|t| parse(&t))
        .unwrap_or_default()
}

/// Codex's models here; empty when it isn't installed or hasn't run yet.
#[tauri::command]
pub fn codex_models() -> Vec<CodexModel> {
    home().map(|h| listed(&h)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_the_models_codex_shows_in_its_order_and_skips_what_it_cant_read() {
        let text = r#"{"fetched_at":"x","models":[
            {"slug":"gpt-6.3-astra","display_name":"GPT-6.3-Astra","description":"Most capable.","visibility":"list","default_reasoning_level":"low","supported_reasoning_levels":[{"effort":"low"},{"effort":"medium"}]},
            {"slug":"codex-auto-review","visibility":"hide","supported_reasoning_levels":[]},
            {"display_name":"no slug"},
            {"slug":"gpt-6-sol"}]}"#;
        assert_eq!(
            parse(text),
            vec![
                CodexModel {
                    slug: "gpt-6.3-astra".into(),
                    name: Some("GPT-6.3-Astra".into()),
                    line: Some("Most capable.".into()),
                    efforts: vec!["low".into(), "medium".into()],
                    default_effort: Some("low".into()),
                },
                CodexModel {
                    slug: "gpt-6-sol".into(),
                    name: None,
                    line: None,
                    efforts: vec![],
                    default_effort: None,
                },
            ]
        );
        assert_eq!(parse("not json"), vec![]);
        assert_eq!(parse("{}"), vec![]);
    }
}
