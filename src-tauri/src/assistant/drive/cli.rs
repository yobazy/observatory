//! `observatory app state|open|tell|answer`, which the assistant runs: it asks the serve
//! that keeps it, over its socket, and prints what happened.

use super::{act, socket, Ask, What, APP_WAIT};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::time::Duration;

pub const APP: &str = "app";

const USAGE: &str = "Usage: observatory app state
       observatory app open thread|project|page|setting <name or id>
       observatory app tell <thread name or id> \"<text>\"
       observatory app answer <thread name or id> \"<2 A, 3 B>\"

state prints what's on the user's screen, what waits on them, open pull requests
and threads, as JSON. open goes there on the device they wrote from. tell
sends a thread a message, and answer picks letters it offers: both wait five
seconds for an Undo, and say what happened. Only the assistant can run these.";

pub fn parse(args: &[String]) -> Result<Ask, String> {
    let words: Vec<&str> = args.iter().map(|a| a.trim()).collect();
    match words.as_slice() {
        ["state"] => Ok(Ask::State),
        ["open", what, name @ ..] => {
            let what = match *what {
                "thread" => What::Thread,
                "project" => What::Project,
                "page" => What::Page,
                "setting" | "settings" => What::Setting,
                other => {
                    return Err(format!(
                        "open takes thread, project, page or setting, not {other}."
                    ))
                }
            };
            let name = name.join(" ").trim().to_string();
            // Settings itself is a place; the others need naming.
            if name.is_empty() && what != What::Setting {
                return Err("Say which one to open.".into());
            }
            Ok(Ask::Open { what, name })
        }
        ["tell", thread, text] if !thread.is_empty() && !text.is_empty() => Ok(Ask::Tell {
            thread: thread.to_string(),
            text: text.to_string(),
        }),
        ["answer", thread, picks] if !thread.is_empty() && !picks.is_empty() => Ok(Ask::Answer {
            thread: thread.to_string(),
            picks: picks.to_string(),
        }),
        ["tell" | "answer", ..] => {
            Err("Give the thread and then the words, each in quotes.".into())
        }
        _ => Err("Say what to do: state, open, tell or answer.".into()),
    }
}

/// The server's answer; or the line that says why there's none.
fn ask(ask: &Ask) -> Result<Value, String> {
    let off = |_| "Not done: Observatory's server isn't answering.".to_string();
    let sends = matches!(ask, Ask::Tell { .. } | Ask::Answer { .. });
    // It may have gone just as the words went.
    let lost = || {
        match sends {
        true => "Can't tell whether it was sent: Observatory's server went away. Look at the thread before sending it again.",
        false => "Not done: Observatory's server went away.",
    }
    };
    let mut line = serde_json::to_value(ask).map_err(|e| format!("Not done: {e}."))?;
    line["from"] = json!(std::env::var("NEBULA_AGENT_ID").unwrap_or_default());
    let mut on = UnixStream::connect(socket()).map_err(off)?;
    let wait = match sends {
        true => act::ALL,
        false => APP_WAIT + Duration::from_secs(10),
    };
    on.set_read_timeout(Some(wait)).map_err(off)?;
    on.write_all(format!("{line}\n").as_bytes()).map_err(off)?;
    let mut got = String::new();
    BufReader::new(on).read_line(&mut got).map_err(|_| lost())?;
    let v: Value = serde_json::from_str(&got).map_err(|_| lost())?;
    match (v.get("ok"), v["err"].as_str()) {
        (Some(ok), _) => Ok(ok.clone()),
        (None, Some(why)) => Err(format!("Not done: {}.", why.trim_end_matches('.'))),
        (None, None) => Err(lost().into()),
    }
}

pub fn run(args: &[String]) -> i32 {
    let what = match parse(args) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("{e}\n\n{USAGE}");
            return 2;
        }
    };
    match ask(&what) {
        Ok(Value::String(line)) => println!("{line}"),
        Ok(v) => println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()),
        Err(why) => {
            println!("{why}");
            return 1;
        }
    }
    0
}
