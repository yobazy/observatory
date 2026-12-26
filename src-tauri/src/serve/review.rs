//! The check before "done" for the threads that run on this machine
//! (review.rs), asked for by an app on another machine or by this server's
//! own copy of the rules (lead_hand/): the checks and the reviewer run here,
//! in the thread's checkout, and what came of it is kept here for every copy
//! (review_record.rs).

use super::commands::{arg, res, Reply};
use crate::{gh, review, review_record};
use serde_json::Value;

/// A review command's answer, or None for a command that isn't one.
pub async fn call(cmd: &str, a: &Value) -> Option<Reply> {
    Some(match cmd {
        "review_state" | "run_checks" | "review_task" => run(cmd, a).await,
        "review_record_read" | "review_record_write" | "review_records" => record(cmd, a).await,
        // What a review by a thread here said on GitHub (reviewFailed.ts).
        "gh_pr_comments" => comments(a).await,
        _ => return None,
    })
}

async fn comments(a: &Value) -> Reply {
    res(gh::review::gh_pr_comments(arg(a, "path")?, arg(a, "number")?).await)
}

async fn run(cmd: &str, a: &Value) -> Reply {
    // An app from before copies shared the check doesn't say whose thread it
    // is: it's refused, and does nothing for this machine's threads, as before.
    let agent: String = arg(a, "agent")?;
    let on = arg::<Option<bool>>(a, "careful")? == Some(true)
        || arg::<Option<bool>>(a, "on")? == Some(true);
    match cmd {
        "review_state" => res(review::review_state(arg(a, "path")?).await),
        "run_checks" => res(review::checks_run(
            arg(a, "path")?,
            arg(a, "checks")?,
            Some(agent),
            on,
            arg(a, "claim")?,
        )
        .await),
        _ => res(review::task_run(
            arg(a, "path")?,
            arg(a, "prompt")?,
            Some(agent),
            on,
            arg(a, "claim")?,
            arg(a, "command")?,
        )
        .await),
    }
}

async fn record(cmd: &str, a: &Value) -> Reply {
    match cmd {
        "review_record_read" => res(review_record::review_record_read(arg(a, "agent")?).await),
        "review_record_write" => res(review_record::review_record_write(
            arg(a, "agent")?,
            arg(a, "rev")?,
            arg(a, "record")?,
        )
        .await),
        _ => res(review_record::review_records(arg(a, "since")?).await),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn a_checkouts_state_is_read_here_for_a_copy_that_names_the_thread() {
        let dir = std::env::temp_dir().join(format!("obs-serve-review-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for args in [
            &["init", "-q"][..],
            &["config", "user.email", "t@t"],
            &["config", "user.name", "t"],
            &["commit", "-qm", "first", "--allow-empty"],
        ] {
            crate::git::git(&dir, args).unwrap();
        }
        let asked = json!({ "path": dir, "agent": "A" });
        let state = call("review_state", &asked).await.unwrap().unwrap();
        assert!(state.as_str().is_some_and(|s| s.len() > 40));
        std::fs::write(dir.join("new.txt"), "x").unwrap();
        assert_ne!(call("review_state", &asked).await.unwrap().unwrap(), state);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn an_app_from_before_checks_were_shared_runs_nothing_here() {
        // As it asks: a path, checks and a prompt, with no thread or no claim.
        let old = json!({ "path": "/nowhere", "checks": ["touch /nowhere/x"], "prompt": "p", "careful": true });
        for cmd in ["review_state", "run_checks", "review_task"] {
            assert_eq!(
                call(cmd, &old).await.unwrap().unwrap_err(),
                "Bad argument agent: invalid type: null, expected a string",
                "{cmd}"
            );
        }
    }

    #[tokio::test]
    async fn a_check_no_copy_claimed_isnt_run() {
        let dir = std::env::temp_dir().join(format!("obs-serve-unclaimed-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let asked = json!({ "path": dir, "checks": ["touch ran"], "prompt": "p", "agent": "nobody-claimed-this", "careful": true, "claim": "a-copy", "command": "touch ran" });
        for cmd in ["run_checks", "review_task"] {
            assert_eq!(
                call(cmd, &asked).await.unwrap().unwrap_err(),
                "Another copy of Observatory has this thread's check, or none took it",
                "{cmd}"
            );
        }
        assert!(!dir.join("ran").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_copy_that_says_the_check_is_off_runs_nothing_whatever_this_machines_file_says() {
        let asked = json!({ "path": "/nowhere", "checks": ["touch ran"], "prompt": "p", "agent": "A", "on": false, "claim": "a-copy", "command": "touch ran" });
        for cmd in ["run_checks", "review_task"] {
            assert_eq!(
                call(cmd, &asked).await.unwrap().unwrap_err(),
                "The check before done is off",
                "{cmd}"
            );
        }
    }

    #[tokio::test]
    async fn a_pull_requests_comments_are_asked_for_by_number_only() {
        let asked = json!({ "path": "/nowhere", "number": "--web" });
        let said = call("gh_pr_comments", &asked).await.unwrap().unwrap_err();
        assert!(said.to_string().contains("number"), "{said}");
    }

    #[tokio::test]
    async fn other_commands_arent_its_own() {
        assert!(call("git_status", &json!({})).await.is_none());
    }
}
