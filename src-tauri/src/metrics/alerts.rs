//! One alert when an app's errors jump, or a new one keeps happening (S180).
//! Counted on the machine that holds the metrics: the last 24 hours against
//! the days before that the app was used on. What was told is kept beside
//! the days (`alerts.json`), so an error is told once, on every device, until
//! it has been quiet for a week, or a later version has it far more.

use super::rows::Step;
use super::DAY_MS;
use crate::health::lease;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;

/// How many days back say what's usual, and how many of them it takes.
const BEFORE: i64 = 14;
const ENOUGH: usize = 3;
/// One not seen in all those days, this often in a day, is new.
const NEW: usize = 5;
/// One that was: this often, and this many times its usual.
const JUMP: usize = 10;
const TIMES: usize = 3;
const QUIET: i64 = 7 * DAY_MS;
const SCREENS: usize = 3;
const FILE: &str = "alerts.json";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Alert {
    /// Which error, and when it was told: another telling is another id.
    pub id: String,
    pub app: String,
    pub name: String,
    pub kind: Option<String>,
    /// In the 24 hours before it was told, and on a usual day.
    pub count: usize,
    pub usual: usize,
    /// Not seen in the two weeks before.
    pub fresh: bool,
    /// The version it happens in most, and the screens, for the events that say.
    pub version: Option<String>,
    pub screens: Vec<Step>,
    pub at: i64,
    /// When it last happened, as last looked at.
    pub last: i64,
    #[serde(default)]
    pub away: bool,
    #[serde(default)]
    pub pushed: bool,
}

type Key = (String, String, Option<String>);

struct Seen<'a> {
    t: i64,
    v: Option<&'a str>,
    from: Option<&'a str>,
}

fn most<'a>(names: impl Iterator<Item = &'a str>) -> Vec<Step> {
    let mut by: BTreeMap<&str, usize> = BTreeMap::new();
    names.for_each(|n| *by.entry(n).or_default() += 1);
    let mut out: Vec<Step> = by
        .into_iter()
        .map(|(n, count)| Step {
            name: n.into(),
            count,
        })
        .collect();
    out.sort_by_key(|s| std::cmp::Reverse(s.count));
    out
}

/// "0.28.1" as numbers, to tell a later one.
fn version(v: &str) -> Vec<u64> {
    v.split(['.', '-']).map_while(|p| p.parse().ok()).collect()
}

/// What `told` becomes now: the errors worth telling added, the ones that
/// went quiet dropped.
pub fn look(told: Vec<Alert>, events: &[Value], now: i64) -> Vec<Alert> {
    let mut used: HashMap<&str, Vec<bool>> = HashMap::new();
    let mut errors: BTreeMap<Key, Vec<Seen>> = BTreeMap::new();
    for e in events {
        let of = |k: &str| e.get(k).and_then(Value::as_str);
        let (Some(t), Some(app)) = (e.get("t").and_then(Value::as_i64), of("app")) else {
            continue;
        };
        let back = (now - t).max(0) / DAY_MS;
        if back > BEFORE {
            continue;
        }
        used.entry(app)
            .or_insert_with(|| vec![false; BEFORE as usize + 1])[back as usize] = true;
        if of("k") == Some("error") {
            let key = (
                app.into(),
                of("n").unwrap_or("").into(),
                of("kind").map(String::from),
            );
            errors.entry(key).or_default().push(Seen {
                t,
                v: of("v"),
                from: of("from"),
            });
        }
    }
    let mut out = Vec::new();
    for mut a in told {
        let key = (a.app.clone(), a.name.clone(), a.kind.clone());
        let mut times: Vec<i64> = errors
            .get(&key)
            .into_iter()
            .flatten()
            .map(|s| s.t)
            .collect();
        times.sort_unstable();
        let mut quiet = false;
        for t in times
            .into_iter()
            .filter(|t| *t > a.last)
            .collect::<Vec<_>>()
        {
            quiet |= t - a.last >= QUIET;
            a.last = t;
        }
        if !quiet && now - a.last < QUIET {
            out.push(a);
        }
    }
    for (key, all) in errors {
        let days = &used[key.0.as_str()];
        let mut by_day = vec![0usize; BEFORE as usize + 1];
        all.iter()
            .for_each(|s| by_day[((now - s.t).max(0) / DAY_MS) as usize] += 1);
        let count = by_day[0];
        let mut before: Vec<usize> = (1..by_day.len())
            .filter(|d| days[*d])
            .map(|d| by_day[d])
            .collect();
        if before.len() < ENOUGH {
            continue;
        }
        before.sort_unstable();
        let usual = before[before.len() / 2];
        let fresh = before.iter().all(|n| *n == 0);
        let worth = (fresh && count >= NEW) || (count >= JUMP && count >= TIMES * usual.max(1));
        let today: Vec<&Seen> = all.iter().filter(|s| now - s.t < DAY_MS).collect();
        let v = most(today.iter().filter_map(|s| s.v)).into_iter().next();
        let was = out
            .iter()
            .position(|a| (&a.app, &a.name, &a.kind) == (&key.0, &key.1, &key.2));
        if let Some(i) = was {
            let a: &Alert = &out[i];
            // Told already: again only when a later version has it far more.
            let later = match (&v, &a.version) {
                (Some(v), Some(old)) => {
                    version(&v.name) > version(old) && v.count >= TIMES * a.count
                }
                _ => false,
            };
            if !later {
                continue;
            }
            out.remove(i);
        } else if !worth {
            continue;
        }
        let mut screens = most(today.iter().filter_map(|s| s.from));
        screens.truncate(SCREENS);
        out.push(Alert {
            id: format!(
                "{}.{}.{}.{now}",
                key.0,
                key.1,
                key.2.as_deref().unwrap_or("-")
            ),
            app: key.0,
            name: key.1,
            kind: key.2,
            count,
            usual,
            fresh,
            version: v.map(|s| s.name),
            screens,
            at: now,
            last: today.iter().map(|s| s.t).max().unwrap_or(now),
            away: false,
            pushed: false,
        });
    }
    out
}

/// The alerts kept in `dir`, looked at afresh, then changed by `f`.
fn change<T>(dir: &Path, now: i64, f: impl FnOnce(&mut Vec<Alert>) -> T) -> Result<T, String> {
    let err = |e: std::io::Error| format!("Couldn't keep the alerts: {e}");
    fs::create_dir_all(dir).map_err(err)?;
    lease::exclusive(&dir.join("alerts.lock"), || {
        let file = dir.join(FILE);
        let was: Vec<Alert> = match fs::read(&file) {
            // One that can't be made out is started afresh.
            Ok(text) => serde_json::from_slice(&text).unwrap_or_default(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(err(e)),
        };
        let events = super::read(dir, now - (BEFORE + 1) * DAY_MS, now);
        let mut all = look(was.clone(), &events, now);
        let out = f(&mut all);
        if all != was {
            let tmp = dir.join("alerts.json.tmp");
            let text = serde_json::to_vec(&all).map_err(|e| e.to_string())?;
            fs::write(&tmp, text)
                .and_then(|()| fs::rename(&tmp, &file))
                .map_err(err)?;
        }
        Ok(out)
    })
}

/// All of them, as last looked at.
pub fn kept(dir: &Path) -> Vec<Alert> {
    let text = fs::read(dir.join("alerts.json")).unwrap_or_default();
    serde_json::from_slice(&text).unwrap_or_default()
}

/// Those this machine tells of. One that sends its desktop app's events to
/// another leaves the telling of them to that one, or there'd be two of each;
/// what a phone or a web page sent here is here alone.
pub fn told_here(mut all: Vec<Alert>, prefs: &Value) -> Vec<Alert> {
    if crate::outcomes::watch::settings(prefs).1.is_some() {
        all.retain(|a| a.app != "desktop");
    }
    all
}

/// The ones not put away, the newest first.
pub fn open(dir: &Path, now: i64) -> Result<Vec<Alert>, String> {
    change(dir, now, |all| {
        let mut open: Vec<Alert> = all.iter().filter(|a| !a.away).cloned().collect();
        open.sort_by_key(|a| std::cmp::Reverse(a.at));
        open
    })
}

/// Put one away, on every device.
pub fn put_away(dir: &Path, id: &str, now: i64) -> Result<(), String> {
    change(dir, now, |all| {
        all.iter_mut()
            .filter(|a| a.id == id)
            .for_each(|a| a.away = true);
    })
}

/// The ones no phone was told of yet, told from now on.
pub fn to_push(dir: &Path, now: i64) -> Result<Vec<Alert>, String> {
    change(dir, now, |all| {
        let mut out = Vec::new();
        for a in all.iter_mut().filter(|a| !a.pushed) {
            a.pushed = true;
            if !a.away {
                out.push(a.clone());
            }
        }
        out
    })
}
