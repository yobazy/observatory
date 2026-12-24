use super::procs::{self, Proc, AGENT_VAR};
use super::sweep::{delete_outputs, jobs_to_stop, outputs, sweep, Scene, Sweep};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const WT: &str = "/code/shop-worktrees/fix";
const DAEMON: u32 = 100;

/// `a1` is the finished thread; its CLI is 200, in session 200.
fn p(pid: u32, ppid: u32, sid: u32, agent: Option<&str>, cwd: &str, ports: &[u16]) -> Proc {
    Proc {
        pid,
        ppid,
        sid,
        started: "1".into(),
        name: "node".into(),
        agent: agent.map(String::from),
        cwd: Some(cwd.into()),
        ports: ports.to_vec(),
    }
}
fn base() -> Vec<Proc> {
    vec![
        p(1, 0, 1, None, "/", &[]),
        p(DAEMON, 1, DAEMON, None, "/home/me", &[39163]),
        p(200, DAEMON, 200, Some("a1"), WT, &[]),
        p(900, 1, 900, None, "/", &[]),
    ]
}
/// The jobs that would be stopped, as their PIDs.
fn stops(extra: &[Proc], gone: bool) -> Vec<Vec<u32>> {
    let mut procs = base();
    procs.extend_from_slice(extra);
    let scene = Scene {
        agents: &["a1".into()],
        worktree: Path::new(WT),
        others: &[
            "/code/shop".into(),
            "/code/blog".into(),
            "/code/shop-worktrees/other".into(),
        ],
        gone,
        daemon: DAEMON,
        me: 900,
    };
    jobs_to_stop(&procs, &scene)
        .iter()
        .map(|j| j.iter().map(|p| p.pid).collect())
        .collect()
}

#[test]
fn a_threads_server_goes_with_the_wrappers_around_it() {
    let a = Some("a1");
    // Run from the thread's shell, still under its CLI.
    let job = [
        p(300, 200, 300, a, WT, &[]),
        p(301, 300, 300, a, WT, &[4477]),
        p(302, 301, 300, a, WT, &[]),
    ];
    assert_eq!(stops(&job, false), [[300, 301, 302]]);
    assert_eq!(stops(&job, true), [[300, 301, 302]]);
    // Left to the system after its shell ended.
    let orphan = [p(310, 1, 305, a, WT, &[4477])];
    assert_eq!(stops(&orphan, false), [[310]]);
}

#[test]
fn another_projects_server_stays_whoever_started_it() {
    // Another thread's, of the same name and even in this worktree.
    assert!(stops(&[p(300, 1, 300, Some("b7"), WT, &[4477])], true).is_empty());
    // No thread's: yours, from a terminal.
    assert!(stops(&[p(300, 1, 300, None, WT, &[4477])], true).is_empty());
    // This thread's, but serving another project, a sibling worktree or the main checkout.
    for dir in ["/code/blog", "/code/shop/web", "/code/shop-worktrees/other"] {
        let job = [
            p(300, 1, 300, Some("a1"), WT, &[]),
            p(301, 300, 300, Some("a1"), dir, &[4477]),
        ];
        assert!(stops(&job, true).is_empty(), "{dir}");
    }
    // A folder that can't be read.
    let mut unknown = p(300, 1, 300, Some("a1"), WT, &[4477]);
    unknown.cwd = None;
    assert!(stops(&[unknown], true).is_empty());
}

#[test]
fn a_helper_every_project_uses_stays_though_this_thread_started_it() {
    // adb or a Gradle daemon, started by the first thread to need one; or a
    // server in a project Observatory doesn't list.
    for dir in ["/", "/home/me/.gradle/daemon/8.9", "/code/unlisted"] {
        let helper = [p(300, 1, 300, Some("a1"), dir, &[5037])];
        assert!(stops(&helper, false).is_empty(), "{dir}");
        assert!(stops(&helper, true).is_empty(), "{dir}");
    }
}

#[test]
fn a_job_with_anyone_elses_work_under_it_stays() {
    let a = Some("a1");
    // tmux started in the worktree, and later your own session in it, which
    // has the thread's id from the server's environment.
    let tmux = [
        p(300, 1, 300, a, WT, &[]),
        p(301, 300, 301, a, WT, &[4477]),
        p(302, 300, 302, a, "/home/me/notes", &[]),
    ];
    assert!(stops(&tmux, true).is_empty() && stops(&tmux, false).is_empty());
    // A hub in `/` with one child here and one serving an unlisted project.
    let hub = [
        p(300, 1, 300, a, "/", &[5037]),
        p(301, 300, 300, a, WT, &[4477]),
        p(302, 300, 300, a, "/code/unlisted", &[4478]),
    ];
    assert!(stops(&hub, true).is_empty() && stops(&hub, false).is_empty());
}

#[test]
fn a_worktree_inside_its_projects_main_checkout_is_still_its_own() {
    let mut procs = base();
    procs.push(p(
        300,
        1,
        300,
        Some("a1"),
        "/code/shop/.worktrees/fix/web",
        &[4477],
    ));
    let scene = Scene {
        agents: &["a1".into()],
        worktree: Path::new("/code/shop/.worktrees/fix"),
        others: &["/code/shop".into()],
        gone: false,
        daemon: DAEMON,
        me: 900,
    };
    assert_eq!(jobs_to_stop(&procs, &scene).len(), 1);
}

#[test]
fn the_agents_own_session_and_nebula_stay() {
    let a = Some("a1");
    // An MCP server the CLI keeps in its session, listening.
    assert!(stops(&[p(300, 200, 200, a, WT, &[8931])], false).is_empty());
    // A daemon the thread started, which runs another thread's agents.
    let nested = [
        p(300, 1, 300, a, WT, &[39999]),
        p(301, 300, 301, Some("b7"), "/tmp", &[]),
    ];
    assert!(stops(&nested, true).is_empty());
    // nebula itself, restarted by the thread and so carrying its id.
    let mut procs = base();
    procs[1].agent = Some("a1".into());
    let scene = Scene {
        agents: &["a1".into()],
        worktree: Path::new(WT),
        others: &[],
        gone: true,
        daemon: DAEMON,
        me: 900,
    };
    assert!(jobs_to_stop(&procs, &scene).is_empty());
}

#[test]
fn what_serves_nothing_stops_only_once_its_folder_is_gone() {
    let watcher = [p(300, 1, 300, Some("a1"), &format!("{WT}/web"), &[])];
    assert!(stops(&watcher, false).is_empty());
    assert_eq!(stops(&watcher, true), [[300]]);
    // A download into somewhere else goes on.
    let other = [p(300, 1, 300, Some("a1"), "/data/models", &[])];
    assert!(stops(&other, true).is_empty());
}

// ---- for real, in temp folders ----

struct Repo {
    tmp: PathBuf,
    ask: Sweep,
}
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.tmp);
    }
}

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.email=t@example.com", "-c", "user.name=t"])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// A project with a merged worktree that has been built in.
fn repo(name: &str) -> Repo {
    let tmp = std::env::temp_dir().join(format!("obs-sweep-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(tmp.join("home/code/shop")).unwrap();
    let tmp = tmp.canonicalize().unwrap();
    let repo = tmp.join("home/code/shop");
    git(&repo, &["init", "-q"]);
    std::fs::write(
        repo.join(".gitignore"),
        "target\ndist/\nnode_modules/\n.env\n",
    )
    .unwrap();
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-qm", "first"]);
    let roots = vec![tmp.join("home/code/shop-worktrees")];
    let worktree = roots[0].join("fix");
    git(
        &repo,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "fix",
            worktree.to_str().unwrap(),
        ],
    );
    for d in ["rs/target/debug", "dist", "node_modules/x/dist"] {
        std::fs::create_dir_all(worktree.join(d)).unwrap();
        std::fs::write(worktree.join(d).join("out"), vec![7u8; 8192]).unwrap();
    }
    std::fs::write(worktree.join("rs/target/CACHEDIR.TAG"), "Signature").unwrap();
    std::fs::write(worktree.join(".env"), "KEY=1").unwrap();
    let head = git(&worktree, &["rev-parse", "HEAD"]);
    Repo {
        ask: Sweep {
            worktree,
            others: vec![repo.clone()],
            repo,
            roots,
            head: Some(head),
            agents: vec![format!("test-{name}-{}", std::process::id())],
            gone: false,
        },
        tmp,
    }
}

#[test]
fn a_merged_worktrees_build_output_goes_and_the_rest_stays() {
    let r = repo("output");
    let wt = &r.ask.worktree;
    let freed = delete_outputs(&r.ask, &r.tmp.join("home")).unwrap();
    assert!(freed >= 16_384, "{freed}");
    assert!(!wt.join("rs/target").exists() && !wt.join("dist").exists());
    assert!(wt.join("node_modules/x/dist/out").exists() && wt.join(".env").exists());
    assert_eq!(delete_outputs(&r.ask, &r.tmp.join("home")), Ok(0));
}

#[test]
fn a_target_that_isnt_cargos_or_is_a_link_stays() {
    let r = repo("notcargo");
    let wt = &r.ask.worktree;
    std::fs::remove_file(wt.join("rs/target/CACHEDIR.TAG")).unwrap();
    // A link to a target shared with other worktrees.
    let shared = r.tmp.join("shared");
    std::fs::create_dir_all(&shared).unwrap();
    std::fs::write(shared.join("CACHEDIR.TAG"), "x").unwrap();
    std::os::unix::fs::symlink(&shared, wt.join("target")).unwrap();
    assert_eq!(outputs(wt).unwrap(), [wt.join("dist")]);
}

#[test]
fn unsaved_work_keeps_everything() {
    let r = repo("dirty");
    let home = r.tmp.join("home");
    let wt = r.ask.worktree.clone();
    std::fs::write(wt.join("notes.txt"), "mine").unwrap();
    let why = delete_outputs(&r.ask, &home).unwrap_err();
    assert_eq!(why, "it has uncommitted changes");
    git(&wt, &["add", "notes.txt"]);
    git(&wt, &["commit", "-qm", "past the merge"]);
    let why = delete_outputs(&r.ask, &home).unwrap_err();
    assert_eq!(why, "it has new commits since it was checked");
    assert!(wt.join("rs/target/debug/out").exists() && wt.join("dist/out").exists());
}

#[test]
fn output_that_holds_a_repository_stays() {
    for bare in [false, true] {
        let r = repo(if bare { "bare" } else { "clone" });
        let deploy = r.ask.worktree.join("dist/site");
        std::fs::create_dir_all(&deploy).unwrap();
        git(
            &deploy,
            if bare {
                &["init", "-q", "--bare"]
            } else {
                &["init", "-q"]
            },
        );
        let home = r.tmp.join("home");
        // The rest still goes.
        assert!(delete_outputs(&r.ask, &home).unwrap() > 0);
        assert!(deploy.exists() && !r.ask.worktree.join("rs/target").exists());
        let why = delete_outputs(&r.ask, &home).unwrap_err();
        assert!(why.ends_with("dist holds a repository"), "{why}");
    }
}

/// Run by the tests below in processes of their own: a server.
#[test]
#[ignore]
fn child_serves() {
    if std::env::var_os("OBS_TEST_SERVE").is_none() {
        return;
    }
    let _l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    // A sandbox's daemon also has a socket, and holds who comes until they go.
    let sock = std::env::current_dir().unwrap().join("dist/s");
    if let Ok(l) = std::os::unix::net::UnixListener::bind(sock) {
        for c in l.incoming() {
            let _ = std::io::Read::read(&mut c.unwrap(), &mut [0]);
        }
    }
    std::thread::sleep(Duration::from_secs(60));
}

/// A server started by `agent` in `cwd`, in a session of its own as an agent's
/// shell has, once it listens.
fn serve(agent: &str, cwd: &Path) -> Child {
    let child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "load::sweep_tests::child_serves", "--ignored"])
        .env("OBS_TEST_SERVE", "1")
        .env(AGENT_VAR, agent)
        .current_dir(cwd)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let until = Instant::now() + Duration::from_secs(30);
    while !procs::all()
        .unwrap()
        .iter()
        .any(|p| p.pid == child.id() && p.agent.as_deref() == Some(agent) && !p.ports.is_empty())
    {
        assert!(Instant::now() < until, "the server never listened");
        std::thread::sleep(Duration::from_millis(100));
    }
    child
}

#[test]
fn a_removed_worktrees_server_is_stopped_and_its_neighbours_arent() {
    let mut r = repo("stop");
    let agent = r.ask.agents[0].clone();
    let blog = r.tmp.join("home/code/blog");
    std::fs::create_dir_all(&blog).unwrap();
    r.ask.others.push(blog.clone());
    let wt = r.ask.worktree.clone();
    let mut mine = serve(&agent, &wt);
    let mut in_blog = serve(&agent, &blog);
    let mut theirs = serve("another-thread", &wt);

    // Still there: asked as if it had gone, nothing is touched.
    r.ask.gone = true;
    // Another process stands for nebula's daemon, which runs none of these.
    let mut nebula = Command::new("sleep").arg("60").spawn().unwrap();
    let daemon = Some(nebula.id());
    let home = r.tmp.join("home");
    let limit = Duration::from_secs(5);
    let out = sweep(&r.ask, &home, daemon, limit);
    assert_eq!(out.kept.as_deref(), Some("its folder is still there"));
    assert_eq!(mine.try_wait().unwrap(), None);

    git(
        &r.ask.repo,
        &["worktree", "remove", "--force", wt.to_str().unwrap()],
    );
    // Without its daemon, nothing is sure: nothing is stopped.
    let out = sweep(&r.ask, &home, Some(u32::MAX / 2), limit);
    assert_eq!(out.kept.as_deref(), Some("nebula isn't running"));
    assert_eq!(mine.try_wait().unwrap(), None);
    // Its parent here is the test, which is never swept, nor what's above it.
    let reaper = std::thread::spawn(move || mine.wait().unwrap());
    let out = sweep(&r.ask, &home, daemon, limit);
    assert_eq!(out.stopped.len(), 1, "{out:?}");
    assert_eq!(out.stopped[0].ports.len(), 1);
    assert!(!reaper.join().unwrap().success());
    assert_eq!(in_blog.try_wait().unwrap(), None);
    assert_eq!(theirs.try_wait().unwrap(), None);
    for c in [&mut in_blog, &mut theirs, &mut nebula] {
        c.kill().unwrap();
        c.wait().unwrap();
    }

    // The project's folder gone too (a disk that went away): nothing is done.
    std::fs::remove_dir_all(&r.ask.repo).unwrap();
    let out = sweep(&r.ask, &home, daemon, limit);
    assert_eq!(
        out.kept.as_deref(),
        Some("its project's folder isn't there")
    );
}

/// Only Linux says who is connected.
#[cfg(target_os = "linux")]
#[test]
fn a_server_someone_is_connected_to_stays_while_its_worktree_does() {
    let r = repo("client");
    let home = r.tmp.join("home");
    let wt = &r.ask.worktree;
    let mut server = serve(&r.ask.agents[0], wt);
    let mut nebula = Command::new("sleep").arg("60").spawn().unwrap();
    let sock = wt.join("dist/s");
    let client = (0..250).find_map(|_| {
        std::thread::sleep(Duration::from_millis(20));
        std::os::unix::net::UnixStream::connect(&sock).ok()
    });
    // Until it has taken the connection.
    let held = (0..250).any(|_| {
        std::thread::sleep(Duration::from_millis(20));
        procs::connected(&[server.id()]) == Some(true)
    });
    let limit = Duration::from_secs(3);
    let with = sweep(&r.ask, &home, Some(nebula.id()), limit);
    let runs = server.try_wait().unwrap().is_none();
    drop(client);
    std::thread::sleep(Duration::from_millis(200));
    let without = sweep(&r.ask, &home, Some(nebula.id()), limit);
    for c in [&mut server, &mut nebula] {
        let _ = c.kill();
        let _ = c.wait();
    }
    assert!(held && runs && with.stopped.is_empty(), "{with:?}");
    assert_eq!(without.stopped.len(), 1, "{without:?}");
}

#[test]
fn a_merged_worktree_with_newer_work_keeps_its_server() {
    let r = repo("newer");
    let wt = r.ask.worktree.clone();
    std::fs::write(wt.join("notes.txt"), "mine").unwrap();
    let mut server = serve(&r.ask.agents[0], &wt);
    let mut nebula = Command::new("sleep").arg("60").spawn().unwrap();
    let home = r.tmp.join("home");
    let limit = Duration::from_secs(5);
    let out = sweep(&r.ask, &home, Some(nebula.id()), limit);
    assert_eq!(out.kept.as_deref(), Some("it has uncommitted changes"));
    assert_eq!(server.try_wait().unwrap(), None);
    // Saved and at the merge again: now it goes, and its output.
    std::fs::remove_file(wt.join("notes.txt")).unwrap();
    let reaper = std::thread::spawn(move || server.wait().unwrap());
    let out = sweep(&r.ask, &home, Some(nebula.id()), limit);
    assert_eq!((out.stopped.len(), out.kept), (1, None));
    assert!(out.freed > 0 && !reaper.join().unwrap().success());
    nebula.kill().unwrap();
    nebula.wait().unwrap();
}

#[test]
fn a_target_in_use_stays() {
    let r = repo("inuse");
    let target = r.ask.worktree.join("rs/target");
    let mut child = serve("builder", &target.join("debug"));
    let home = r.tmp.join("home");
    // The rest still goes.
    assert!(delete_outputs(&r.ask, &home).unwrap() > 0);
    assert!(target.join("debug/out").exists());
    assert!(!r.ask.worktree.join("dist").exists());
    child.kill().unwrap();
    child.wait().unwrap();
    assert!(delete_outputs(&r.ask, &home).unwrap() > 0);
    assert!(!target.exists());
}
