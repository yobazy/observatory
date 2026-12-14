//! What an edit changed, as the reader shows it: diff lines from the call
//! alone, or the patch the CLI logged with the lines it landed on.

use super::MAX_PATCH_LINES;

/// What an edit or a write changed, as diff lines, clipped.
pub(super) fn change_of(tool: &str, input: &serde_json::Value) -> Option<String> {
    let s = |v: &serde_json::Value, k: &str| {
        v.get(k).and_then(|t| t.as_str()).unwrap_or("").to_string()
    };
    let pairs: Vec<(String, String)> = match tool {
        "Edit" => vec![(s(input, "old_string"), s(input, "new_string"))],
        "MultiEdit" => input
            .get("edits")
            .and_then(|e| e.as_array())
            .map(|a| {
                a.iter()
                    .map(|e| (s(e, "old_string"), s(e, "new_string")))
                    .collect()
            })
            .unwrap_or_default(),
        "Write" => vec![(String::new(), s(input, "content"))],
        _ => return None,
    };
    let mut lines = vec![];
    for (i, (old, new)) in pairs.iter().enumerate() {
        if i > 0 {
            lines.push("…".to_string());
        }
        lines.extend(old.lines().map(|l| format!("- {l}")));
        lines.extend(new.lines().map(|l| format!("+ {l}")));
    }
    if lines.is_empty() {
        return None;
    }
    Some(clip_lines(lines))
}

/// Diff lines past `MAX_PATCH_LINES` dropped, saying how many.
fn clip_lines(mut lines: Vec<String>) -> String {
    let more = lines.len().saturating_sub(MAX_PATCH_LINES);
    lines.truncate(MAX_PATCH_LINES);
    if more > 0 {
        lines.push(format!("… {more} more lines"));
    }
    lines.join("\n")
}

/// An edit's change as the CLI logged it, with the lines it landed on: each
/// hunk starts "@@ -old,n +new,m @@", then "- old", "+ new" and "  same"
/// lines. A new file is all added, from line 1, under a "new file" line; a
/// deleted one (Codex's, `codex_log`) all removed under "deleted file"; a
/// moved one starts "rename from <old path>".
pub(super) fn patch_of(result: &serde_json::Value) -> Option<String> {
    let hunks = result.get("structuredPatch").and_then(|p| p.as_array());
    let kind = result.get("type").and_then(|t| t.as_str());
    let mut lines = vec![];
    if let Some(from) = result.get("movedFrom").and_then(|f| f.as_str()) {
        lines.push(format!("rename from {from}"));
    }
    for h in hunks.into_iter().flatten() {
        let num = |k: &str| h.get(k).and_then(|v| v.as_i64()).unwrap_or(0);
        lines.push(format!(
            "@@ -{},{} +{},{} @@",
            num("oldStart"),
            num("oldLines"),
            num("newStart"),
            num("newLines")
        ));
        for l in h
            .get("lines")
            .and_then(|l| l.as_array())
            .into_iter()
            .flatten()
        {
            let l = l.as_str().unwrap_or("");
            let (sign, text) = l.split_at(l.chars().next().map_or(0, char::len_utf8));
            lines.push(match sign {
                "+" | "-" => format!("{sign} {text}"),
                // "\ No newline at end of file" says nothing about the code.
                "\\" => continue,
                _ => format!("  {text}"),
            });
        }
    }
    if matches!(kind, Some("create" | "delete")) {
        let content = result.get("content").and_then(|c| c.as_str()).unwrap_or("");
        let (sign, head) = if kind == Some("create") {
            ("+", "new file")
        } else {
            ("-", "deleted file")
        };
        let body: Vec<_> = content.lines().map(|l| format!("{sign} {l}")).collect();
        let hunk = match (sign, body.len()) {
            (_, 0) => None,
            ("+", n) => Some(format!("@@ -0,0 +1,{n} @@")),
            (_, n) => Some(format!("@@ -1,{n} +0,0 @@")),
        };
        // Claude Code logs a write's patch as well when there is one.
        if lines.iter().all(|l| !l.starts_with("@@")) {
            lines.extend(hunk);
            lines.extend(body);
        }
        lines.insert(0, head.to_string());
    }
    (!lines.is_empty()).then(|| clip_lines(lines))
}

#[cfg(test)]
mod tests {
    use super::patch_of;
    use serde_json::json;

    #[test]
    fn a_deleted_file_reads_as_removed_from_its_first_line() {
        let r = json!({ "type": "delete", "content": "a\nb" });
        assert_eq!(
            patch_of(&r).as_deref(),
            Some("deleted file\n@@ -1,2 +0,0 @@\n- a\n- b")
        );
    }

    #[test]
    fn a_moved_file_says_where_it_came_from_ahead_of_its_hunks() {
        let r = json!({ "movedFrom": "/r/old.ts", "structuredPatch": [
            { "oldStart": 4, "oldLines": 1, "newStart": 4, "newLines": 1, "lines": ["-x", "+y"] }
        ] });
        assert_eq!(
            patch_of(&r).as_deref(),
            Some("rename from /r/old.ts\n@@ -4,1 +4,1 @@\n- x\n+ y")
        );
        let pure = json!({ "movedFrom": "/r/old.ts", "structuredPatch": [] });
        assert_eq!(patch_of(&pure).as_deref(), Some("rename from /r/old.ts"));
    }

    #[test]
    fn an_empty_new_file_is_still_new() {
        let r = json!({ "type": "create", "content": "", "structuredPatch": [] });
        assert_eq!(patch_of(&r).as_deref(), Some("new file"));
    }
}
