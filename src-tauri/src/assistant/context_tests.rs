//! The assistant's context file: what waits on you first, across the
//! machines, then each one's projects; kept small; and this machine's
//! threads as the daemon's world has them.

use super::context::{self, Machine, Project, State, ThreadLine};
use super::desk::Asked;
use super::plan::{Proj, Thread, Tree, World};
use std::collections::HashMap;
use std::path::Path;

const MIN: i64 = 60_000;
/// A fixed now: 100 days in, on the minute.
const NOW: i64 = 100 * 24 * 60 * MIN;

fn thread(name: &str, state: State) -> ThreadLine {
    ThreadLine {
        name: name.into(),
        state,
        branch: None,
        since: None,
        asks: None,
        said: None,
        agent: None,
        lead: false,
    }
}

/// One that got there `minutes` ago.
fn ago(name: &str, state: State, minutes: i64) -> ThreadLine {
    ThreadLine {
        since: Some(NOW - minutes * MIN),
        ..thread(name, state)
    }
}

fn project(name: &str, path: &str, threads: Vec<ThreadLine>) -> Project {
    Project {
        name: name.into(),
        path: path.into(),
        threads,
    }
}

fn machine(name: &str, here: bool, projects: Vec<Project>) -> Machine {
    Machine {
        name: name.into(),
        here,
        seen_at: (!here).then_some(NOW - 4 * MIN),
        projects,
        top: None,
    }
}

fn top(text: &str, project: Option<&str>) -> Option<crate::serve::schedule::Top> {
    Some(crate::serve::schedule::Top {
        text: text.into(),
        project: project.map(String::from),
        score: 16.0,
        machine: None,
    })
}

fn at(ms: i64) -> String {
    format!("at minute {}", (ms - NOW) / MIN)
}

#[test]
fn it_opens_with_what_waits_on_you_everywhere_then_each_machine() {
    let mut pc = machine(
        "pc",
        true,
        vec![
            project(
                "garden",
                "/home/me/garden",
                vec![
                    ago("Checkout redesign", State::Waiting, 12),
                    ThreadLine {
                        branch: Some("health-check".into()),
                        ..ago("Health check", State::Working, 1)
                    },
                    thread("Search index", State::Working),
                    ago("Release notes", State::Ready, 200),
                    thread("Cron sync", State::Stopped),
                    thread("Old one", State::Done),
                ],
            ),
            project("blog", "/home/me/blog", vec![]),
            project("tools", "/home/me/tools", vec![]),
            project("tools", "/srv/tools", vec![]),
        ],
    );
    pc.top = top("Cache the plant images", Some("garden"));
    let mut mac = machine(
        "mac",
        false,
        vec![project(
            "site",
            "",
            vec![
                thread("From an older app", State::Waiting),
                ThreadLine {
                    branch: Some("sync".into()),
                    asks: Some("Ship today?\n A today · B Monday".into()),
                    ..ago("Sync config", State::Waiting, 3 * 24 * 60)
                },
                ThreadLine {
                    asks: Some("Ship it anyway?".into()),
                    said: Some("Import built · 🔴 CI failing".into()),
                    ..ago("Bank import", State::Waiting, 5)
                },
                ThreadLine {
                    said: Some("Docs match the app · 🔴 one link is dead".into()),
                    ..ago("Docs pass", State::Ready, 0)
                },
            ],
        )],
    );
    mac.top = top("Write the post", None);
    assert_eq!(
        context::render(&[pc, mac], NOW, &at),
        "# What's on my machines\n\n\
         Observatory refreshed this at minute 0. You run on pc: tasks you start go there.\n\
         \n## Waiting on me\n\n\
         - Sync config [sync] · site on mac · 3d · asks: Ship today? A today · B Monday\n\
         - Checkout redesign · garden on pc · 12m\n\
         - Bank import · site on mac · 5m · asks: Ship it anyway?\n\
         - From an older app · site on mac\n\
         \n## Ready for me\n\n\
         - Docs pass · site on mac · just now\n\
         - Release notes · garden on pc · 3h\n\
         \n## In the last day\n\n\
         - Docs pass · site on mac · finished just now · says: Docs match the app · 🔴 one link is dead\n\
         - Bank import · site on mac · finished 5m ago, waiting on me · says: Import built · 🔴 CI failing\n\
         - Release notes · garden on pc · finished 3h ago\n\
         \n## Top idea\n\n\
         - Cache the plant images · garden on pc\n\
         - Write the post · mac\n\
         \n## pc (you run here)\n\
         \n### garden (/home/me/garden)\n\
         - Listed above: 1 waiting, 1 ready\n\
         - Working: Health check [health-check]; Search index\n\
         - Stopped: Cron sync\n\
         - Done lately: Old one\n\
         \nNothing open: blog, tools (/home/me/tools), tools (/srv/tools)\n\
         \n## mac (last heard from at minute -4)\n\
         \n### site\n\
         - Listed above: 3 waiting, 1 ready\n"
    );
}

#[test]
fn with_nothing_waiting_it_says_so_and_the_same_minute_writes_the_same_file() {
    let m = || {
        let half = ThreadLine {
            since: Some(NOW - 90_500),
            ..thread("Draft", State::Ready)
        };
        [machine("pc", true, vec![project("blog", "/b", vec![half])])]
    };
    let minute = |_: i64| "now".to_string();
    let text = context::render(&m(), NOW, &minute);
    assert!(text.contains("## Waiting on me\n\nNothing.\n"), "{text}");
    assert_eq!(context::render(&m(), NOW + 59_999, &minute), text);
}

const STATES: [State; 5] = [
    State::Waiting,
    State::Ready,
    State::Working,
    State::Stopped,
    State::Done,
];

#[test]
fn a_big_fleet_still_fits_in_20_kb_and_names_every_machine() {
    let big = |name: &str, here: bool| {
        let threads = |_| {
            (0..40)
                .map(|t| {
                    let name =
                        format!("A rather long thread name, number {t}, about the login page");
                    ago(&name, STATES[t % 5], t as i64)
                })
                .collect()
        };
        let one = |p| {
            let name = format!("project-number-{p}");
            project(
                &name,
                &format!("/home/someone/Programming/{name}"),
                threads(p),
            )
        };
        machine(name, here, (0..80).map(one).collect())
    };
    let fleet = [big("pc", true), big("mac", false), big("laptop", false)];
    let text = context::render(&fleet, NOW, &at);
    assert!(text.len() <= context::MAX_BYTES, "{} bytes", text.len());
    for m in [
        "## pc (you run here)",
        "## mac (last heard from at minute -4)",
        "## laptop",
        // The oldest waiting first, and how many it leaves out.
        "## Waiting on me\n\n- A rather long thread name, number 35, about the login page · project-number-0 on pc · 35m\n",
        "- And 1860 more.",
        "### project-number-0",
        // Past the ones written out, still named, to start a task in.
        "project-number-79",
    ] {
        assert!(text.contains(m), "{m} missing");
    }
}

#[test]
fn whats_done_gives_way_before_anything_that_waits_on_you() {
    // 60 waiting (about 7 KB) and done ones that would fill the file twice.
    let threads = |p: usize| {
        let wait = ago(&format!("Waits {p}"), State::Waiting, 5);
        let done = |i| thread(&format!("Done {i} {}", "x".repeat(60)), State::Done);
        std::iter::once(wait).chain((0..5).map(done)).collect()
    };
    let one = |p| project(&format!("p{p}"), &format!("/r/p{p}"), threads(p));
    let text = context::render(&[machine("pc", true, (0..60).map(one).collect())], NOW, &at);
    assert!(text.len() <= context::MAX_BYTES, "{} bytes", text.len());
    for p in 0..60 {
        assert!(
            text.contains(&format!("- Waits {p} · p{p} on pc · 5m\n")),
            "{p}"
        );
    }
    assert!(text.contains("- Done lately: Done 0 "));
    assert!(!text.contains("Done 4 "));
}

/// This machine's world: garden (a main checkout and `fix-login`) and the
/// assistant's own project, with these threads: id, worktree, name, status,
/// unseen, archived.
fn world(folder: &Path, threads: &[(&str, &str, &str, &str, bool, bool)]) -> World {
    let proj = |id: &str, name: &str, path: &str| Proj {
        id: id.into(),
        name: name.into(),
        repo_path: path.into(),
    };
    let tree = |id: &str, project: &str, path: &str, branch: &str| Tree {
        id: id.into(),
        project_id: project.into(),
        path: path.into(),
        branch: branch.into(),
        is_main: branch == "main",
    };
    let own = folder.display().to_string();
    World {
        projects: vec![
            proj("p1", "garden", "/r/garden"),
            proj("p9", "Assistant", &own),
        ],
        worktrees: vec![
            tree("w1", "p1", "/r/garden", "main"),
            tree("w2", "p1", "/r/garden-fix", "fix-login"),
            tree("w9", "p9", &own, "main"),
        ],
        threads: threads
            .iter()
            .map(|(id, wt, name, status, unseen, archived)| Thread {
                id: id.to_string(),
                worktree_id: wt.to_string(),
                name: name.to_string(),
                status: status.to_string(),
                archived: *archived,
                unseen: *unseen,
                alive: true,
                kind: "claude".into(),
                orchestrator: false,
                status_changed_at: 7,
            })
            .collect(),
    }
}

const FOLDER: &str = "/home/me/.local/share/observatory/assistant";

/// This machine's threads as the file has them: name, state, what it asks.
fn told(w: &World, asking: &[(&str, &str)]) -> Vec<(String, State, Option<String>)> {
    let asking: HashMap<String, String> = asking
        .iter()
        .map(|(id, q)| (id.to_string(), q.to_string()))
        .collect();
    let m = context::here(
        w,
        "pc",
        Path::new(FOLDER),
        &asking,
        &HashMap::new(),
        &HashMap::new(),
    );
    assert_eq!(m.projects.len(), 1);
    let threads = m.projects.into_iter().flat_map(|p| p.threads);
    threads.map(|t| (t.name, t.state, t.asks)).collect()
}

#[test]
fn this_machines_threads_come_from_its_world_without_the_assistants_own() {
    let folder = Path::new(FOLDER);
    let w = world(
        folder,
        &[
            ("a1", "w1", "Read me", "finished", true, false),
            ("a2", "w2", "Fix login", "needs_feedback", false, false),
            ("a3", "w1", "Old", "finished", false, true),
            ("a9", "w9", "Assistant", "running", false, false),
        ],
    );
    let m = context::here(
        &w,
        "pc",
        folder,
        &HashMap::new(),
        &HashMap::new(),
        &HashMap::new(),
    );
    assert_eq!(m.projects.len(), 1);
    let since = |id: &str, t: ThreadLine| ThreadLine {
        since: Some(7),
        agent: Some(id.into()),
        ..t
    };
    assert_eq!(
        m.projects[0].threads,
        vec![
            since("a1", thread("Read me", State::Ready)),
            since(
                "a2",
                ThreadLine {
                    branch: Some("fix-login".into()),
                    ..thread("Fix login", State::Waiting)
                }
            ),
        ]
    );
}

#[test]
fn a_lead_in_a_main_checkout_isnt_a_task_but_a_task_about_leads_is() {
    let w = world(
        Path::new(FOLDER),
        &[
            ("a1", "w1", "Lead", "running", false, false),
            ("a2", "w1", "lead  Garden", "finished", true, false),
            ("a3", "w1", "Lead chat avatars", "running", false, false),
            ("a4", "w2", "Lead garden", "running", false, false),
        ],
    );
    assert_eq!(
        told(&w, &[]),
        vec![
            ("Lead chat avatars".into(), State::Working, None),
            ("Lead garden".into(), State::Working, None),
        ]
    );
}

#[test]
fn a_lead_is_told_of_only_while_it_needs_something_from_you() {
    let w = world(
        Path::new(FOLDER),
        &[
            ("a1", "w1", "Lead", "running", false, false),
            ("a2", "w1", "lead  Garden", "needs_feedback", false, false),
            ("a3", "w2", "Fix login", "running", false, false),
        ],
    );
    let open = |id: &str| {
        let asked = Asked {
            since: 3,
            asks: "Keep retrying?".into(),
        };
        HashMap::from([(id.to_string(), asked)])
    };
    let lines = |desks| {
        let m = context::here(
            &w,
            "pc",
            Path::new(FOLDER),
            &HashMap::new(),
            &HashMap::new(),
            &desks,
        );
        let threads = m.projects.into_iter().flat_map(|p| p.threads);
        let waiting = threads.filter(|t| t.state == State::Waiting);
        waiting
            .map(|t| (t.name, t.since, t.asks))
            .collect::<Vec<_>>()
    };
    let (name, top) = (|| "garden's lead".to_string(), "All projects lead");
    // A prompt in its terminal waits whatever its desk says.
    assert_eq!(lines(HashMap::new()), vec![(name(), Some(7), None)]);
    assert_eq!(
        lines(open("a1")),
        vec![
            (top.into(), Some(3), Some("Keep retrying?".into())),
            (name(), Some(7), None),
        ]
    );
}

#[test]
fn a_finished_thread_that_asked_something_waits_read_or_not_until_it_works_again() {
    let w = world(
        Path::new(FOLDER),
        &[
            ("a1", "w1", "Unread", "finished", true, false),
            ("a2", "w1", "Read", "finished", false, false),
            ("a3", "w1", "Answered", "running", false, false),
            ("a4", "w1", "Quiet", "finished", false, false),
        ],
    );
    assert_eq!(
        told(&w, &[("a1", "Ship today?"), ("a2", ""), ("a3", "Which?")]),
        vec![
            ("Unread".into(), State::Waiting, Some("Ship today?".into())),
            ("Read".into(), State::Waiting, None),
            ("Answered".into(), State::Working, None),
            ("Quiet".into(), State::Done, None),
        ]
    );
}

#[test]
fn the_top_leads_question_is_in_its_last_reply_and_goes_as_it_works_again() {
    let told = |status: &str| {
        let w = world(
            Path::new(FOLDER),
            &[("a1", "w1", "Lead", status, false, false)],
        );
        let asking = HashMap::from([("a1".to_string(), "Ship today?".to_string())]);
        let m = context::here(
            &w,
            "pc",
            Path::new(FOLDER),
            &asking,
            &HashMap::new(),
            &HashMap::new(),
        );
        let threads = m.projects.into_iter().flat_map(|p| p.threads);
        threads
            .map(|t| (t.name, t.lead, t.asks))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        told("finished"),
        vec![("All projects lead".into(), true, Some("Ship today?".into()))]
    );
    assert_eq!(told("running"), vec![]);
}
