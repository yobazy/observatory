// scripts/serve-pc.sh against a fake pc: a clone of a local origin, a fake
// HOME, and npm, cargo, systemctl and curl stand-ins on PATH. The fake build
// writes the commit into the binary and the web page, so each test can read
// which build is in place; a BREAK_BUILD file in a commit fails its build, and
// BREAK_SERVER builds a server that never comes up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const script = path.resolve("scripts/serve-pc.sh");

const fakes = {
  npm: `#!/bin/bash
echo "npm $*" >>"$FAKE_CALLS"
case "$1 $2" in
  ci*) mkdir -p node_modules ;;
  "run build") mkdir -p dist ;;
  "run build:web") mkdir -p dist-web && git rev-parse --short HEAD >dist-web/index.html ;;
esac`,
  cargo: `#!/bin/bash
echo "cargo $*" >>"$FAKE_CALLS"
[[ -f ../BREAK_BUILD ]] && { echo "error[E0308]: mismatched types"; exit 101; }
mkdir -p target/release
{ git rev-parse --short HEAD; if [[ -f ../BREAK_SERVER ]]; then echo BROKEN; fi; } >target/release/observatory`,
  systemctl: `#!/bin/bash
echo "systemctl $*" >>"$FAKE_CALLS"
case "$2" in
  restart) if grep -q BROKEN "$OBSERVATORY_SERVE_DIR/observatory"; then echo failed; else echo active; fi >"$FAKE_SERVER" ;;
  is-active) [[ "$(cat "$FAKE_SERVER" 2>/dev/null)" == active ]] ;;
esac`,
  curl: `#!/bin/bash
if [[ "$(cat "$FAKE_SERVER" 2>/dev/null)" == active ]]; then printf 403; else printf 000; exit 7; fi`,
  // The build turn a first install takes itself (the Mac has no flock).
  flock: `#!/bin/bash
[[ ! -f "$HOME/busy" ]]`,
};

// An installed server that knows `heavy`: it runs the command unless the
// machine is busy. `before` runs once it has the turn.
const queueing = (before = "") => `#!/bin/bash
# observatory heavy
[[ "$1 $2 $3 $4" == "heavy --wait 20 --" && -z "\${OBSERVATORY_HEAVY:-}" ]] || exit 2
if [[ -f "$HOME/busy" ]]; then
  echo "observatory: gave up after 20 min, still waiting: a heavy step is running on pc (cargo test in x). \\\`bash\\\` didn't run. Try again later; OBSERVATORY_HEAVY=off skips the line." >&2
  exit 75
fi
${before}
shift 4
OBSERVATORY_HEAVY=build exec "$@"
`;

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "serve-pc-"));
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  const origin = path.join(root, "origin.git");
  const work = path.join(root, "work");
  const clone = path.join(root, "clone");
  mkdirSync(bin);
  mkdirSync(home);
  for (const [name, body] of Object.entries(fakes)) {
    writeFileSync(path.join(bin, name), body + "\n");
    chmodSync(path.join(bin, name), 0o755);
  }
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: home,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    OBSERVATORY_SERVE_CLONE: clone,
    OBSERVATORY_SERVE_DIR: path.join(home, ".local/share/observatory-serve"),
    OBSERVATORY_SERVE_WAIT: "2",
    FAKE_CALLS: path.join(root, "calls"),
    FAKE_SERVER: path.join(root, "server"),
  };
  const run = (cmd, ...args) => execFileSync(cmd, args, { env, encoding: "utf8" });
  run("git", "init", "-q", "--bare", "-b", "main", origin);
  run("git", "init", "-q", "-b", "main", work);
  mkdirSync(path.join(work, "src-tauri"));
  writeFileSync(path.join(work, "src-tauri/.keep"), "");
  writeFileSync(path.join(work, "package-lock.json"), "{}\n");
  run("git", "-C", work, "add", "-A");
  run("git", "-C", work, "commit", "-qm", "A");
  run("git", "-C", work, "remote", "add", "origin", origin);
  run("git", "-C", work, "push", "-q", "origin", "main");
  run("git", "clone", "-q", origin, clone);

  const dir = env.OBSERVATORY_SERVE_DIR;
  const state = path.join(home, ".local/state/observatory-serve-update");
  return {
    root,
    clone,
    dir,
    state,
    // A merge to main: `files` written (null removes one), committed, pushed.
    merge(message, files = {}) {
      for (const [f, body] of Object.entries(files)) {
        if (body === null) rmSync(path.join(work, f));
        else writeFileSync(path.join(work, f), body);
      }
      run("git", "-C", work, "add", "-A");
      run("git", "-C", work, "commit", "-qm", message, "--allow-empty");
      run("git", "-C", work, "push", "-q", "origin", "main");
      return git(work, "rev-parse", "--short", "HEAD");
    },
    // A stand-in for the installed server's binary, one that runs.
    app(body) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "observatory"), body);
      chmodSync(path.join(dir, "observatory"), 0o755);
    },
    busy(on) {
      if (on) writeFileSync(path.join(home, "busy"), "");
      else rmSync(path.join(home, "busy"));
    },
    tick(cmd = "tick", more = {}) {
      writeFileSync(env.FAKE_CALLS, "");
      const r = spawnSync("bash", [script, cmd], { env: { ...env, ...more }, encoding: "utf8" });
      const calls = readFileSync(env.FAKE_CALLS, "utf8").trim().split("\n").filter(Boolean);
      return { status: r.status, out: r.stdout + r.stderr, calls };
    },
    read: (f) => readFileSync(path.join(dir, f), "utf8").trim(),
    stateOf: (f) => (existsSync(path.join(state, f)) ? readFileSync(path.join(state, f), "utf8").trim() : null),
    done: () => rmSync(root, { recursive: true, force: true }),
  };
}

const restarts = (calls) => calls.filter((c) => c === "systemctl --user restart observatory-serve").length;

test("a merge to main is built, put in with the last build kept as .prev, and the server restarted", (t) => {
  const pc = setup();
  t.after(pc.done);
  const a = git(pc.clone, "rev-parse", "--short", "HEAD");
  let r = pc.tick();
  assert.equal(r.status, 0, r.out);
  assert.equal(pc.read("observatory"), a);

  const b = pc.merge("B");
  r = pc.tick();
  assert.equal(r.status, 0, r.out);
  assert.equal(pc.read("observatory"), b);
  assert.equal(pc.read("web/index.html"), b);
  assert.equal(pc.read("observatory.prev"), a);
  assert.equal(pc.read("web.prev/index.html"), a);
  assert.equal(git(pc.clone, "rev-parse", "--short", "HEAD"), b);
  assert.equal(pc.stateOf("installed"), b);
  assert.equal(restarts(r.calls), 1);
  assert.deepEqual(
    r.calls.filter((c) => !c.startsWith("systemctl")),
    ["npm run build", "npm run build:web", "cargo build --release --locked"],
    "npm ci only when the lockfile changed",
  );
  assert.match(r.out, new RegExp(`installed ${b}, and observatory-serve is up`));

  r = pc.tick();
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.calls, [], "nothing new: no build, no restart");
});

test("a commit that doesn't build leaves the server alone and isn't tried again", (t) => {
  const pc = setup();
  t.after(pc.done);
  const a = git(pc.clone, "rev-parse", "--short", "HEAD");
  pc.tick();

  const broken = pc.merge("broken", { BREAK_BUILD: "" });
  let r = pc.tick();
  assert.equal(r.status, 1);
  assert.match(r.out, /mismatched types/);
  assert.match(r.out, new RegExp(`couldn't build ${broken}; the server keeps running ${a}`));
  assert.equal(pc.read("observatory"), a);
  assert.equal(restarts(r.calls), 0);
  assert.equal(pc.stateOf("failed"), broken);

  r = pc.tick();
  assert.equal(r.status, 0);
  assert.deepEqual(r.calls, [], "the failed commit isn't built again");

  const fixed = pc.merge("fixed", { BREAK_BUILD: null });
  r = pc.tick();
  assert.equal(r.status, 0, r.out);
  assert.equal(pc.read("observatory"), fixed);
  assert.equal(pc.stateOf("failed"), null);
});

test("a server that doesn't come back gets the previous build again", (t) => {
  const pc = setup();
  t.after(pc.done);
  const a = git(pc.clone, "rev-parse", "--short", "HEAD");
  pc.tick();

  const bad = pc.merge("bad", { BREAK_SERVER: "" });
  let r = pc.tick();
  assert.equal(r.status, 1);
  assert.match(r.out, new RegExp(`observatory-serve didn't come back on ${bad}; putting the previous build back`));
  assert.match(r.out, new RegExp(`back on ${a}`));
  assert.equal(restarts(r.calls), 2);
  assert.equal(pc.read("observatory"), a);
  assert.equal(pc.read("web/index.html"), a);
  assert.equal(pc.stateOf("installed"), a);
  assert.equal(pc.stateOf("failed"), bad);
  assert.equal(readFileSync(path.join(pc.root, "server"), "utf8").trim(), "active");

  r = pc.tick();
  assert.deepEqual(r.calls, [], "the bad commit isn't put in again");
});

test("rollback puts the previous build back and skips main until the next merge", (t) => {
  const pc = setup();
  t.after(pc.done);
  const a = git(pc.clone, "rev-parse", "--short", "HEAD");
  pc.tick();
  const b = pc.merge("B");
  pc.tick();

  let r = pc.tick("rollback");
  assert.equal(r.status, 0, r.out);
  assert.equal(pc.read("observatory"), a);
  assert.equal(pc.stateOf("installed"), a);
  assert.equal(pc.stateOf("failed"), b);
  r = pc.tick();
  assert.deepEqual(r.calls, []);

  const c = pc.merge("C");
  r = pc.tick();
  assert.equal(pc.read("observatory"), c);
});

test("a clone off main, or with changes, is left alone", (t) => {
  const pc = setup();
  t.after(pc.done);
  pc.tick();
  const before = git(pc.clone, "rev-parse", "HEAD");
  pc.merge("B");

  git(pc.clone, "checkout", "-q", "-b", "trying-something");
  let r = pc.tick();
  assert.equal(r.status, 1);
  assert.match(r.out, /is on trying-something, not main; leaving it alone/);

  git(pc.clone, "checkout", "-q", "main");
  writeFileSync(path.join(pc.clone, "package-lock.json"), "{ \"edited\": true }\n");
  r = pc.tick();
  assert.equal(r.status, 1);
  assert.match(r.out, /has changes; leaving it alone/);
  assert.equal(git(pc.clone, "rev-parse", "HEAD"), before);
  assert.deepEqual(r.calls, []);
});

test("a tick while another update runs does nothing, and a dead one's lock doesn't count", (t) => {
  const pc = setup();
  t.after(pc.done);
  mkdirSync(path.join(pc.state, "lock"), { recursive: true });
  writeFileSync(path.join(pc.state, "lock/pid"), String(process.pid));
  let r = pc.tick();
  assert.equal(r.status, 0);
  assert.match(r.out, /an update is already running/);
  assert.deepEqual(r.calls, []);

  writeFileSync(path.join(pc.state, "lock/pid"), "999999");
  r = pc.tick();
  assert.equal(r.status, 0, r.out);
  assert.equal(restarts(r.calls), 1);
  assert.equal(existsSync(path.join(pc.state, "lock")), false);
});

test("install writes a timer that runs the clone's script, and counts the build already in as installed", (t) => {
  const pc = setup();
  t.after(pc.done);
  // pc's server as it was put in by hand: the clone's own build, copied over.
  const a = git(pc.clone, "rev-parse", "--short", "HEAD");
  mkdirSync(path.join(pc.clone, "src-tauri/target/release"), { recursive: true });
  writeFileSync(path.join(pc.clone, "src-tauri/target/release/observatory"), a + "\n");
  mkdirSync(pc.dir, { recursive: true });
  writeFileSync(path.join(pc.dir, "observatory"), a + "\n");

  let r = pc.tick("install");
  assert.equal(r.status, 0, r.out);
  assert.equal(pc.stateOf("installed"), a);
  const units = path.join(pc.root, "home/.config/systemd/user");
  const service = readFileSync(path.join(units, "observatory-serve-update.service"), "utf8");
  assert.match(service, new RegExp(`ExecStart=/bin/bash "${pc.clone}/scripts/serve-pc.sh" tick`));
  assert.match(service, /Environment=PATH=%h\/\.cargo\/bin:/);
  assert.match(readFileSync(path.join(units, "observatory-serve-update.timer"), "utf8"), /OnUnitInactiveSec=10min/);
  assert.deepEqual(r.calls, ["systemctl --user daemon-reload", "systemctl --user enable --now observatory-serve-update.timer"]);

  r = pc.tick();
  assert.deepEqual(r.calls, [], "the build already in isn't rebuilt");
});

test("a busy machine defers the update before npm and retries the same commit", (t) => {
  const pc = setup();
  t.after(pc.done);
  const a = git(pc.clone, "rev-parse", "--short", "HEAD");
  pc.app(queueing());
  pc.busy(true);
  const first = pc.tick();
  assert.equal(first.status, 0, first.out);
  assert.deepEqual(first.calls, []);
  assert.equal(pc.stateOf("failed"), null);
  const why = `main at ${a}: gave up after 20 min, still waiting: a heavy step is running on pc \\(cargo test in x\\)$`;
  assert.match(pc.tick("status").out, new RegExp(`^Deferred since \\d{4}-.*: ${why}`, "m"));
  pc.busy(false);
  // Unattended, a leaked override doesn't skip the line either.
  assert.match(pc.tick("tick", { OBSERVATORY_HEAVY: "off" }).out, /installed .* is up/);
  assert.doesNotMatch(pc.tick("status").out, /Deferred/);
});

test("a deferred `now` is still built by a later tick, even a commit ticks skip", (t) => {
  for (const skipped of ["failed", "installed"]) {
    const pc = setup();
    t.after(pc.done);
    const a = git(pc.clone, "rev-parse", "--short", "HEAD");
    mkdirSync(pc.state, { recursive: true });
    writeFileSync(path.join(pc.state, skipped), a + "\n");
    pc.app(queueing());
    pc.busy(true);
    const now = pc.tick("now");
    assert.equal(now.status, 75, now.out);
    assert.match(now.out, /the timer is off/);
    assert.equal(pc.tick().status, 0, "still busy");
    pc.busy(false);
    assert.match(pc.tick().out, new RegExp(`installed ${a}`), skipped);
    assert.deepEqual(pc.tick().calls, [], "built once, not on every tick");
  }
});

test("compile by hand doesn't skip the line", (t) => {
  const pc = setup();
  t.after(pc.done);
  for (const more of [{}, { OBSERVATORY_HEAVY: "build" }, { OBSERVATORY_SERVE_STEP: "1" }]) {
    const r = pc.tick("compile", more);
    assert.equal(r.status, 1);
    assert.match(r.out, /run scripts\/serve-pc\.sh now/);
    assert.deepEqual(r.calls, []);
  }
});

test("a clone changed while the build waited is left alone, and the commit isn't marked failed", (t) => {
  const pc = setup();
  t.after(pc.done);
  pc.app(queueing('echo edited >"$OBSERVATORY_SERVE_CLONE/package-lock.json"'));
  const r = pc.tick();
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /deferred main at .*has changes; leaving it alone/);
  assert.deepEqual(r.calls, []);
  assert.equal(pc.stateOf("failed"), null);
});

test("without a server that knows `heavy`, the build takes the turn itself", (t) => {
  const pc = setup();
  t.after(pc.done);
  const a = git(pc.clone, "rev-parse", "--short", "HEAD");
  // An older one would open the app.
  pc.app('#!/bin/bash\ntouch "$HOME/opened"\n');
  pc.busy(true);
  let r = pc.tick();
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /another build is running/);
  assert.deepEqual(r.calls, []);
  pc.busy(false);
  r = pc.tick();
  assert.match(r.out, new RegExp(`installed ${a}`));
  assert.equal(existsSync(path.join(pc.root, "home/opened")), false);
  const turn = JSON.parse(readFileSync(path.join(pc.root, "home/.config/observatory/turns/build.0.turn"), "utf8"));
  assert.equal(turn.place, "observatory");
  assert.ok(turn.pid > 0 && turn.since > 1e12);
});

const noFlock = spawnSync("flock", ["--version"]).error ? "no flock here" : false;
test("a first build and one holding heavy's lock don't run at once", { skip: noFlock }, async (t) => {
  const pc = setup();
  t.after(pc.done);
  rmSync(path.join(pc.root, "bin/flock"));
  const turns = path.join(pc.root, "home/.config/observatory/turns");
  mkdirSync(turns, { recursive: true });
  const holder = spawn("flock", [path.join(turns, "build.0.turn"), "sh", "-c", "echo held; exec sleep 60"], {
    detached: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const stop = () => {
    try {
      process.kill(-holder.pid, "SIGKILL");
    } catch {
      // Already stopped.
    }
  };
  t.after(stop);
  await once(holder.stdout, "data");
  const wait = { OBSERVATORY_SERVE_QUEUE_WAIT: "0" };
  const r = pc.tick("tick", wait);
  assert.match(r.out, /another build is running/);
  assert.deepEqual(r.calls, []);
  const closed = once(holder, "close");
  stop();
  await closed;
  assert.match(pc.tick("tick", wait).out, /installed .* is up/);
});

test("a good server that takes a few of systemd's restarts to come up isn't rolled back", (t) => {
  const pc = setup();
  t.after(pc.done);
  const bin = (name, body) => writeFileSync(path.join(pc.root, "bin", name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  bin("sleep", "exit 0");
  // Up at the 45th second's look, past two restarts 15 s apart.
  bin(
    "systemctl",
    `echo "systemctl $*" >>"$FAKE_CALLS"
case "$2" in
  restart) echo 0 >"$FAKE_SERVER.looks"; exit 1 ;;
  is-active)
    n=$(($(cat "$FAKE_SERVER.looks") + 1)); echo "$n" >"$FAKE_SERVER.looks"
    ((n >= 45)) || exit 3
    echo active >"$FAKE_SERVER" ;;
esac`,
  );
  const r = pc.tick("tick", { OBSERVATORY_SERVE_WAIT: "" });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /installed .* is up/);
  assert.equal(restarts(r.calls), 1);
});
