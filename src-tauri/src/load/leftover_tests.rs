//! leftover.rs on real processes, each started and ended by its own test.

use super::super::procs::{started, AGENT_VAR};
use super::*;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::process::{Child, Command};

struct Place {
    dir: PathBuf,
    kids: Vec<Child>,
}

impl Place {
    fn new(name: &str) -> Place {
        let dir = std::env::temp_dir().join(format!("obs-left-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("wt/.sandbox/data")).unwrap();
        std::fs::create_dir_all(dir.join("other")).unwrap();
        std::fs::write(dir.join("wt/.sandbox/data/x.db"), "x").unwrap();
        let dir = std::fs::canonicalize(dir).unwrap();
        Place { dir, kids: vec![] }
    }
    /// A process of `agent`'s in `cwd` with the sandbox's database open, and
    /// its PID. In a session of its own, as a command a thread runs is.
    fn job(&mut self, agent: &str, cwd: &str) -> u32 {
        self.job_with(agent, cwd, "wt/.sandbox/data/x.db", "wt/.sandbox/data")
    }
    fn job_with(&mut self, agent: &str, cwd: &str, open: &str, data: &str) -> u32 {
        let kid = Command::new("setsid")
            .args(["sleep", "60"])
            .env(AGENT_VAR, agent)
            .env(nebula_core::env::DATA_DIR, self.dir.join(data))
            .current_dir(self.dir.join(cwd))
            .stdin(std::fs::File::open(self.dir.join(open)).unwrap())
            .spawn()
            .unwrap();
        let pid = kid.id();
        self.kids.push(kid);
        // Until it's `sleep`: its environment is there to read then.
        for _ in 0..100 {
            let is = std::fs::read_to_string(format!("/proc/{pid}/comm")).unwrap_or_default();
            if is.trim() == "sleep" {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        pid
    }
    fn look(&self, limit: Option<Duration>) -> Result<usize, String> {
        let ask = Sweep {
            worktree: self.dir.join("wt"),
            repo: self.dir.join("repo"),
            roots: Vec::new(),
            head: None,
            agents: vec!["left-a1".into()],
            others: vec![self.dir.join("other")],
            gone: true,
        };
        // Stands in for nebula's: a process of nobody's here.
        let folders = [self.dir.join("wt/.sandbox")];
        leftover(&ask, &folders, Some(1), limit)
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        for k in &mut self.kids {
            let _ = k.kill();
            let _ = k.wait();
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn runs(p: &mut Place, i: usize) -> bool {
    p.kids[i].try_wait().unwrap().is_none()
}

const LIMIT: Option<Duration> = Some(Duration::from_secs(2));

#[test]
fn its_own_threads_sandbox_is_stopped_and_only_that() {
    let mut p = Place::new("own");
    assert_eq!(p.look(LIMIT), Ok(0));
    let own = p.job("left-a1", "wt");
    // The same thread's, elsewhere and on nothing here.
    std::fs::write(p.dir.join("other/f"), "x").unwrap();
    p.job_with("left-a1", "other", "other/f", "other");
    assert_eq!(p.look(None), Ok(1));
    assert!(runs(&mut p, 0), "looking stops nothing");
    assert!(data_in(own, &p.dir.join("wt")) && !data_in(own, &p.dir.join("other")));
    // It's this test's child, so it's there until it's waited for.
    let mut kid = p.kids.remove(0);
    let waits = std::thread::spawn(move || kid.wait());
    assert_eq!(p.look(LIMIT), Ok(1));
    waits.join().unwrap().unwrap();
    assert_eq!(started(own), None);
    assert!(runs(&mut p, 0));
}

#[test]
fn anyone_elses_process_on_the_sandbox_keeps_it_and_runs_on() {
    // Another thread's, and this thread's that works in another checkout.
    for (n, agent, cwd) in [("theirs", "left-b7", "wt"), ("away", "left-a1", "other")] {
        let mut p = Place::new(n);
        // One of its own beside it isn't stopped either.
        p.job("left-a1", "wt");
        let pid = p.job(agent, cwd);
        let why = format!("a process that's still running (PID {pid}) uses its .sandbox/");
        assert_eq!(p.look(LIMIT), Err(why));
        assert!(runs(&mut p, 0) && runs(&mut p, 1));
    }
}

#[test]
fn a_job_of_its_own_that_isnt_a_sandbox_keeps_it_and_runs_on() {
    let mut p = Place::new("job");
    let pid = p.job_with("left-a1", "wt", "wt/.sandbox/data/x.db", "other");
    let why = format!("a process that's still running (PID {pid}) uses its .sandbox/");
    assert_eq!(p.look(LIMIT), Err(why));
    assert!(runs(&mut p, 0));
}

#[test]
fn a_tcp_connection_counts_as_in_use() {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    // Python stands in for a browser on a dev server.
    let code = "import socket,sys,time\ns=socket.create_connection(('127.0.0.1',int(sys.argv[1])))\ntime.sleep(60)";
    let port = l.local_addr().unwrap().port().to_string();
    let mut kid = Command::new("python3")
        .args(["-c", code, &port])
        .spawn()
        .unwrap();
    let held = l.accept();
    let up = procs::talking(&[kid.id()]);
    let _ = kid.kill();
    let _ = kid.wait();
    assert!(held.is_ok());
    assert_eq!((up, procs::talking(&[])), (Some(true), Some(false)));
}

#[test]
fn a_sandbox_someone_is_connected_to_is_told_apart() {
    let dir = std::env::temp_dir().join(format!("obs-left-conn-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let sock: &Path = &dir.join("daemon.sock");
    // Python stands in for the daemon: it listens, and takes who comes.
    let code = "import socket,sys\ns=socket.socket(socket.AF_UNIX)\ns.bind(sys.argv[1])\ns.listen()\nc=s.accept()\nopen(sys.argv[1]+'.in','w')\nc[0].recv(1)\nopen(sys.argv[1]+'.out','w')\nc[0].close()\ns.accept()";
    let mut kid = Command::new("python3")
        .args(["-c", code, sock.to_str().unwrap()])
        .spawn()
        .unwrap();
    let there = |f: &str| {
        let f = dir.join(f);
        (0..250).any(|_| {
            std::thread::sleep(Duration::from_millis(20));
            f.exists()
        })
    };
    assert!(there("daemon.sock"));
    let pids = [kid.id()];
    let before = procs::connected(&pids);
    let client = (0..50).find_map(|_| {
        std::thread::sleep(Duration::from_millis(20));
        UnixStream::connect(sock).ok()
    });
    assert!(there("daemon.sock.in"));
    let during = procs::connected(&pids);
    drop(client);
    assert!(there("daemon.sock.out"));
    std::thread::sleep(Duration::from_millis(100));
    let after = procs::connected(&pids);
    let _ = kid.kill();
    let _ = kid.wait();
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(
        (before, during, after),
        (Some(false), Some(true), Some(false))
    );
}
