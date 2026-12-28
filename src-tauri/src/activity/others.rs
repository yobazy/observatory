//! What else is running on the machine, outside every project: the reason a
//! machine is busy is as often a browser or a virtual machine as a thread.
//! Added up by app, and by name only: nothing here can be acted on, and a
//! command line outside the projects is none of Activity's business.
use super::{base, Proc, Row};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Other {
    pub name: String,
    pub cpu: f32,
    pub memory: u64,
    pub count: usize,
}

/// As many of the busiest, and of the largest, as are told apart. What the
/// rest take shows as the difference from the machine's own meters.
const MOST: usize = 8;

/// What to call a process. Linux keeps 15 letters of the name, and a program
/// can put its main thread's there instead (node's is "MainThread"): then the
/// program it was started as says it better.
pub(super) fn name_of(row: &Row, args: &HashMap<u32, String>) -> String {
    let name = base(&row.comm);
    let poor = cfg!(target_os = "linux") && (name == "MainThread" || row.comm.len() == 15);
    let program = args.get(&row.pid).and_then(|a| a.split_whitespace().next());
    match program.map(base) {
        Some(program) if poor && !program.is_empty() => program.to_string(),
        _ => name.to_string(),
    }
}

/// The app a process belongs to: a Mac app's helpers are inside its bundle
/// (`/Applications/Google Chrome.app/…/Google Chrome Helper.app/…`), and
/// Linux's own threads are all children of pid 2.
fn app_of(row: &Row, args: &HashMap<u32, String>) -> String {
    if cfg!(target_os = "linux") && (row.pid == 2 || row.ppid == 2) {
        return "Linux kernel".into();
    }
    let bundle = row
        .comm
        .split('/')
        .find_map(|part| part.strip_suffix(".app"));
    bundle
        .map(str::to_string)
        .unwrap_or_else(|| name_of(row, args))
}

pub(super) fn others(rows: &[Row], args: &HashMap<u32, String>, listed: &[Proc]) -> Vec<Other> {
    let listed: HashSet<u32> = listed.iter().map(|p| p.pid).collect();
    let mut apps: HashMap<String, Other> = HashMap::new();
    for row in rows.iter().filter(|r| !listed.contains(&r.pid)) {
        let name = app_of(row, args);
        let app = apps.entry(name.clone()).or_insert(Other {
            name,
            cpu: 0.0,
            memory: 0,
            count: 0,
        });
        app.cpu += if row.paused { 0.0 } else { row.cpu };
        app.memory += row.rss_kb * 1024;
        app.count += 1;
    }
    let mut all: Vec<Other> = apps.into_values().collect();
    all.sort_by(|a, b| b.memory.cmp(&a.memory).then(a.name.cmp(&b.name)));
    let large: HashSet<String> = all.iter().take(MOST).map(|o| o.name.clone()).collect();
    all.sort_by(|a, b| b.cpu.total_cmp(&a.cpu).then(b.memory.cmp(&a.memory)));
    let mut at = 0;
    all.retain(|o| {
        at += 1;
        at <= MOST || large.contains(&o.name)
    });
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{build, parse_ps, tests::snap, Sessions};

    #[test]
    fn an_apps_helpers_count_as_the_app_and_a_projects_processes_do_not_count() {
        let mut input = snap("p300\nn/tmp/shop\n", "");
        input.ps.push_str("700 1 30.0 1000 00:03 S Tue Dec 22 09:01:02 2026 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper\n701 1 9.0 1000 00:03 T Tue Dec 22 09:01:02 2026 /usr/bin/yes\n");
        let rows = parse_ps(&input.ps);
        let listed = build(&input, &["/tmp/shop".into()], 500, &Sessions::new());
        let got = others(&rows, &HashMap::new(), &listed);
        // 201's helper (80.5) and 700's (30.0) are one Chrome.
        assert_eq!(got[0].name, "Google Chrome");
        assert_eq!((got[0].cpu, got[0].count), (110.5, 2));
        assert_eq!(got[0].memory, 901_000 * 1024);
        // The dev server is the project's, and a stopped process takes no CPU.
        assert!(got.iter().all(|o| o.name != "node"));
        assert_eq!(got.iter().find(|o| o.name == "yes").unwrap().cpu, 0.0);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn a_name_linux_cut_or_a_program_changed_is_read_from_its_command() {
        let args = crate::activity::parse_args(
            "7 /usr/bin/node server.js\n8 /opt/chrome-headless-shell --x\n",
        );
        let named = |pid: u32, comm: &str| {
            let line = format!("{pid} 1 0.0 1 00:01 S Tue Dec 22 09:01:02 2026 {comm}");
            name_of(&parse_ps(&line)[0], &args)
        };
        assert_eq!(named(7, "MainThread"), "node");
        assert_eq!(named(8, "chrome-headless"), "chrome-headless-shell");
        assert_eq!(named(7, "postgres"), "postgres");
        assert_eq!(named(9, "MainThread"), "MainThread");
    }

    #[test]
    fn a_large_idle_app_is_kept_beside_the_busy_ones() {
        let mut ps = String::new();
        for i in 0..20 {
            let kb = if i == 0 { 9_000_000 } else { 1_000 };
            ps.push_str(&format!(
                "{} 1 {i}.0 {kb} 00:03 S Tue Dec 22 09:01:02 2026 /usr/bin/app{i}\n",
                100 + i
            ));
        }
        let got = others(&parse_ps(&ps), &HashMap::new(), &[]);
        assert_eq!(got[0].name, "app19");
        assert!(got.iter().any(|o| o.name == "app0"));
        assert!(got.len() <= 2 * MOST);
    }
}
