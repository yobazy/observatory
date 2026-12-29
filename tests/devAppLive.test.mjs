// scripts/dev-app.sh live: which commit Observatory Live runs, in a made-up
// home with its own origin and a stand-in for npm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const mac = { skip: process.platform !== "darwin" && "dev-app.sh is for a Mac" };

function setup() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "dev-app-live-")));
  const [home, bin, origin, work] = ["home", "bin", "origin.git", "work"].map((d) => path.join(root, d));
  mkdirSync(bin);
  mkdirSync(home);
  // `npm ci` makes node_modules; `npm run tauri dev` says where it ran and stays up.
  writeFileSync(path.join(bin, "npm"), `#!/bin/sh\nif [ "$1" = ci ]; then mkdir -p node_modules && touch node_modules/.package-lock.json; exit; fi\necho "$PWD|$CARGO_TARGET_DIR" >>"${root}/ran"\nexec sleep 60\n`);
  writeFileSync(path.join(bin, "launchctl"), "#!/bin/sh\nexit 1\n");
  // `npx tauri icon <source> … -o <folder>`: a line for each, and the 1024 it leaves.
  writeFileSync(path.join(bin, "npx"), `#!/bin/sh\necho "$3" >>"${root}/drew"\nfor out; do :; done\necho x >"$out/1024x1024.png"\n`);
  for (const f of ["npm", "launchctl", "npx"]) chmodSync(path.join(bin, f), 0o755);
  const env = { ...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  delete env.CARGO_TARGET_DIR;
  const git = (cwd, args, more = {}) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...env, ...more } }).trim();
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["clone", "-q", origin, work]);
  mkdirSync(path.join(work, "scripts"));
  mkdirSync(path.join(work, "src-tauri/icons"), { recursive: true });
  copyFileSync("scripts/dev-app.sh", path.join(work, "scripts/dev-app.sh"));
  writeFileSync(path.join(work, "package-lock.json"), "{}");
  writeFileSync(path.join(work, "src-tauri/icons/app-icon.svg"), "#78b0ec");
  writeFileSync(path.join(work, ".gitignore"), "src-tauri/icons/dev/\nnode_modules/\n");
  git(work, ["checkout", "-q", "-B", "main"]);
  git(work, ["add", "-A"]);
  git(work, ["commit", "-qm", "base"]);
  git(work, ["push", "-q", "origin", "main"]);
  const commit = (branch, file, message, at) => {
    git(work, ["checkout", "-q", branch]);
    writeFileSync(path.join(work, file), message);
    git(work, ["add", "-A"]);
    git(work, ["commit", "-qm", message], at ? { GIT_COMMITTER_DATE: at } : {});
    git(work, ["push", "-q", "origin", branch]);
    const sha = git(work, ["rev-parse", "HEAD"]);
    git(work, ["checkout", "-q", "main"]);
    return sha;
  };
  const state = path.join(home, "Library/Application Support/Observatory Dev");
  const live = (...args) => {
    const r = spawnSync("/bin/bash", [path.join(work, "scripts/dev-app.sh"), "live", ...args], { encoding: "utf8", env });
    return `${r.stdout}${r.stderr}`;
  };
  return {
    work,
    git,
    commit,
    live,
    src: path.join(state, "live-src"),
    ran: () => (existsSync(path.join(root, "ran")) ? readFileSync(path.join(root, "ran"), "utf8").trim().split("\n") : []),
    drew: () => (existsSync(path.join(root, "drew")) ? readFileSync(path.join(root, "drew"), "utf8").trim().split("\n") : []),
    done: () => {
      live("stop");
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Waits for the app to have been started `n` times: it's left running, so nothing says when. */
async function started(s, n) {
  for (const end = Date.now() + 20_000; s.ran().length < n && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
  assert.equal(s.ran().length, n);
}

test("live runs the live branch in a worktree of its own, with your checkout's build, and your checkout stays put", mac, async () => {
  const s = setup();
  try {
    s.git(s.work, ["branch", "live"]);
    const held = s.commit("live", "pr.txt", "main + #7\n\nLeft out: #8 (draft)");
    const before = s.git(s.work, ["rev-parse", "HEAD"]);
    const said = s.live();
    assert.match(said, /^Pulled main \+ #7 \(no change\)\. Left out: #8 \(draft\)\.$/m);
    await started(s, 1);
    assert.equal(s.git(s.src, ["rev-parse", "HEAD"]), held);
    assert.deepEqual(s.ran(), [`${s.src}|${s.work}/src-tauri/target`]);
    assert.deepEqual([s.git(s.work, ["rev-parse", "HEAD"]), s.git(s.work, ["branch", "--show-current"])], [before, "main"]);
    // Opened again: the next one, in the app that's running.
    const next = s.commit("live", "pr2.txt", "main + #7, #9");
    const again = s.live();
    assert.match(again, /^Pulled main \+ #7, #9\.$/m);
    assert.match(again, /Live already/);
    assert.equal(s.git(s.src, ["rev-parse", "HEAD"]), next);
    // `live here`: over to the checkout.
    assert.match(s.live("here"), /Stopped live/);
    await started(s, 2);
    assert.deepEqual(s.ran()[1], `${s.work}|`);
  } finally {
    s.done();
  }
});

test("live is main when there's no live branch, or it stopped following main", mac, () => {
  const s = setup();
  try {
    const base = s.git(s.work, ["rev-parse", "HEAD"]);
    assert.match(s.live(), /^Pulled main only \(/m);
    assert.equal(s.git(s.src, ["rev-parse", "HEAD"]), base);
    s.git(s.work, ["branch", "live"]);
    const held = s.commit("live", "pr.txt", "main + #7");
    // main just moved: live is a minute behind, still the one to run.
    s.commit("main", "a.txt", "merged now");
    s.live();
    assert.equal(s.git(s.src, ["rev-parse", "HEAD"]), held);
    // It moved two hours ago and live never followed.
    s.git(s.work, ["reset", "-q", "--hard", base]);
    s.git(s.work, ["push", "-q", "-f", "origin", "main"]);
    const old = s.commit("main", "b.txt", "merged long ago", new Date(Date.now() - 2 * 3600_000).toISOString());
    assert.match(s.live(), /^Pulled main only \(/m);
    assert.equal(s.git(s.src, ["rev-parse", "HEAD"]), old);
  } finally {
    s.done();
  }
});

test("changes in the live worktree are kept, and it says it didn't pull", mac, () => {
  const s = setup();
  try {
    s.live();
    writeFileSync(path.join(s.src, "package-lock.json"), '{"mine":1}');
    s.commit("main", "a.txt", "newer");
    assert.match(s.live(), /^Didn't pull: .*live-src has changes\.$/m);
    assert.equal(readFileSync(path.join(s.src, "package-lock.json"), "utf8"), '{"mine":1}');
  } finally {
    s.done();
  }
});

test("the Dev icon is drawn once, scaled down from 1024, and again when new artwork is pulled", mac, () => {
  const s = setup();
  try {
    const twice = ["src-tauri/icons/dev/drawing.svg", "src-tauri/icons/dev/1024x1024.png"];
    const drawn = path.join(s.src, "src-tauri/icons/dev/app-icon.svg");
    s.live();
    assert.deepEqual(s.drew(), twice);
    assert.equal(readFileSync(drawn, "utf8").trim(), "#ff9857");
    s.live("stop");
    s.live();
    assert.deepEqual(s.drew(), twice);
    s.live("stop");
    // A minute old: a Mac's bash compares whole seconds.
    const then = new Date(Date.now() - 60_000);
    utimesSync(drawn, then, then);
    s.commit("main", "src-tauri/icons/app-icon.svg", "new #78b0ec");
    // The script is as old as the first icon: only the artwork is newer.
    utimesSync(path.join(s.src, "scripts/dev-app.sh"), then, then);
    s.live();
    assert.deepEqual(s.drew(), [...twice, ...twice]);
    assert.equal(readFileSync(drawn, "utf8").trim(), "new #ff9857");
  } finally {
    s.done();
  }
});
