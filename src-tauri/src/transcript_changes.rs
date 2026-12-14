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
/// lines. A new file is all added, from line 1.
pub(super) fn patch_of(result: &serde_json::Value) -> Option<String> {
    let hunks = result.get("structuredPatch").and_then(|p| p.as_array());
    let mut lines = vec![];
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
    if lines.is_empty() && result.get("type").and_then(|t| t.as_str()) == Some("create") {
        let content = result.get("content").and_then(|c| c.as_str())?;
        let added: Vec<_> = content.lines().map(|l| format!("+ {l}")).collect();
        lines.push(format!("@@ -0,0 +1,{} @@", added.len()));
        lines.extend(added);
    }
    (!lines.is_empty()).then(|| clip_lines(lines))
}
