//! `observatory app state|open`, which the assistant runs: it asks the serve
//! that keeps it, over its socket, and prints what happened.

use super::{socket, Ask, What, APP_WAIT};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::time::Duration;

pub const APP: &str = "app";

const USAGE: &str = "Usage: observatory app state
       observatory app open thread|project|page|setting <name or id>

state prints what's on the user's screen, what waits on them, open pull requests
and threads, as JSON. open goes there on the device they wrote from. Only the
assistant can run these.";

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
        _ => Err("Say what to do: state, or open.".into()),
    }
}

fn ask(ask: &Ask) -> Result<Value, String> {
    let off = |_| "Observatory's server isn't answering".to_string();
    let mut line = serde_json::to_value(ask).map_err(|e| e.to_string())?;
    line["from"] = json!(std::env::var("NEBULA_AGENT_ID").unwrap_or_default());
    let mut on = UnixStream::connect(socket()).map_err(off)?;
    on.set_read_timeout(Some(APP_WAIT + Duration::from_secs(10)))
        .map_err(off)?;
    on.write_all(format!("{line}\n").as_bytes()).map_err(off)?;
    let mut got = String::new();
    BufReader::new(on).read_line(&mut got).map_err(off)?;
    let v: Value = serde_json::from_str(&got).map_err(|_| "Observatory's server went away")?;
    match v.get("ok") {
        Some(ok) => Ok(ok.clone()),
        None => Err(v["err"]
            .as_str()
            .unwrap_or("Observatory's server went away")
            .into()),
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
            println!("Not done: {why}.");
            return 1;
        }
    }
    0
}
