// scripts/dev-app.sh import: the released app's state copied into Observatory
// Dev's places, run against a made-up home with stand-ins for ps and launchctl.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const script = path.resolve("scripts/dev-app.sh");
const mac = { skip: process.platform !== "darwin" && "dev-app.sh is for a Mac" };
const RELEASE_BIN = "/Applications/Observatory.app/Contents/MacOS/observatory";
const DEV_BIN = "/Applications/Observatory Dev.app/Contents/MacOS/observatory";

function put(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A home with the released app's files, and `ps` answering `processes`. */
function setup(processes) {
  const root = mkdtempSync(path.join(tmpdir(), "dev-app-import-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  put(path.join(bin, "ps"), `#!/bin/sh\ncat <<'PS'\n${processes.join("\n")}\nPS\n`);
  put(path.join(bin, "launchctl"), `#!/bin/sh\necho "$*" >>"${root}/launchctl.log"\n`);
  chmodSync(path.join(bin, "ps"), 0o755);
  chmodSync(path.join(bin, "launchctl"), 0o755);
  const run = () =>
    spawnSync("/bin/bash", [script, "import"], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin` },
    });
  return { root, home, run, done: () => rmSync(root, { recursive: true, force: true }) };
}

const support = (home) => path.join(home, "Library/Application Support/dev.bazil.observatory");

test("import refuses while either app is open, and copies nothing", mac, () => {
  for (const [ps, says] of [
    [`101 ${RELEASE_BIN}`, /^dev-app: Observatory is open\. Quit it first/],
    [`102 ${DEV_BIN} -psn_0_12345`, /^dev-app: Observatory Dev is open\. Quit it first/],
  ]) {
    const h = setup([ps]);
    put(path.join(support(h.home), "desktop.json"), "{}");
    const out = h.run();
    assert.equal(out.status, 1);
    assert.match(out.stderr, says);
    assert.equal(existsSync(path.join(support(h.home), "dev")), false);
    h.done();
  }
});

test("import copies prefs, guard files and webview storage into Dev's, moving Dev's old ones aside", mac, () => {
  // The phone's server and a hook run from the released binary don't count as the app open.
  const h = setup([`201 ${RELEASE_BIN} serve --port 7420 --owner me`, `202 ${RELEASE_BIN} --status-hook --dir x`]);
  const sup = support(h.home);
  put(path.join(sup, "desktop.json"), '{"theme":"night"}');
  put(path.join(sup, "devices.json"), '{"devices":[{"id":"phone"}]}');
  put(path.join(sup, "moments/2026-12-01/note.md"), "a moment");
  put(path.join(sup, "run-free-claude"), `exe='${RELEASE_BIN}'\nconfig='${sup}/permissions.json'\n`);
  put(path.join(sup, "dev/desktop.json"), '{"theme":"old dev"}');
  put(path.join(h.home, "Library/Caches/dev.bazil.observatory/daemon-start.log"), "started");
  put(path.join(h.home, "Library/Caches/dev.bazil.observatory/WebKit/NetworkCache/x"), "cache");
  const guard = path.join(h.home, ".config/observatory");
  put(path.join(guard, "scopes.json"), "{}");
  put(path.join(guard, "traffic.log"), "line\n");
  put(path.join(guard, "bin/observatory"), "#!/bin/sh\n");
  put(path.join(guard, "leads/lead-shop.md"), "notes");
  put(path.join(guard, "dev/scopes.json"), '{"old":true}');
  const webkit = path.join(h.home, "Library/WebKit/dev.bazil.observatory/WebsiteData/Default");
  put(path.join(webkit, "salt"), "salt");
  put(path.join(webkit, "abc/abc/LocalStorage/localstorage.sqlite3"), "storage");
  put(path.join(h.home, "Library/LaunchAgents/dev.bazil.observatory.serve.plist"), `<array><string>${DEV_BIN}</string>`);

  const out = h.run();
  assert.equal(out.status, 0, out.stderr);

  const dev = path.join(sup, "dev");
  assert.equal(readFileSync(path.join(dev, "desktop.json"), "utf8"), '{"theme":"night"}');
  assert.equal(readFileSync(path.join(dev, "devices.json"), "utf8"), '{"devices":[{"id":"phone"}]}');
  assert.equal(readFileSync(path.join(dev, "moments/2026-12-01/note.md"), "utf8"), "a moment");
  assert.equal(existsSync(path.join(dev, "dev")), false);
  // Run free's launcher now names Dev's binary and folder.
  assert.equal(readFileSync(path.join(dev, "run-free-claude"), "utf8"), `exe='${DEV_BIN}'\nconfig='${sup}/dev/permissions.json'\n`);
  // The cache's files, not the webview's cache.
  assert.deepEqual(readdirSync(path.join(h.home, "Library/Caches/dev.bazil.observatory/dev")), ["daemon-start.log"]);
  // The guard's files, not its folders.
  assert.deepEqual(readdirSync(path.join(guard, "dev")).sort(), ["scopes.json", "traffic.log"]);
  assert.equal(readFileSync(path.join(guard, "dev/scopes.json"), "utf8"), "{}");
  // The webview's storage, under Dev's bundle id.
  const devWebkit = path.join(h.home, "Library/WebKit/dev.bazil.observatory.devbuild/WebsiteData/Default");
  assert.equal(readFileSync(path.join(devWebkit, "salt"), "utf8"), "salt");
  assert.equal(readFileSync(path.join(devWebkit, "abc/abc/LocalStorage/localstorage.sqlite3"), "utf8"), "storage");

  // What Dev had is kept, not deleted.
  const backups = path.join(h.home, "Library/Application Support/Observatory Dev/import-backup");
  const [stamp] = readdirSync(backups);
  assert.equal(readFileSync(path.join(backups, stamp, "Application Support/desktop.json"), "utf8"), '{"theme":"old dev"}');
  assert.equal(readFileSync(path.join(backups, stamp, "guard/scopes.json"), "utf8"), '{"old":true}');
  // The released app's files are as they were.
  assert.equal(readFileSync(path.join(sup, "run-free-claude"), "utf8"), `exe='${RELEASE_BIN}'\nconfig='${sup}/permissions.json'\n`);
  // Dev's phone server is restarted, so it reads what was copied.
  assert.match(readFileSync(path.join(h.root, "launchctl.log"), "utf8"), /^kickstart -k gui\/\d+\/dev\.bazil\.observatory\.serve$/m);
  assert.match(out.stdout, /devices\.json/);
  h.done();
});

test("import leaves the phone's server alone when the released app runs it", mac, () => {
  const h = setup([]);
  put(path.join(support(h.home), "desktop.json"), "{}");
  put(path.join(h.home, "Library/LaunchAgents/dev.bazil.observatory.serve.plist"), `<array><string>${RELEASE_BIN}</string>`);
  const out = h.run();
  assert.equal(out.status, 0, out.stderr);
  assert.equal(existsSync(path.join(h.root, "launchctl.log")), false);
  assert.match(out.stdout, /nothing at .*WebKit\/dev\.bazil\.observatory$/m);
  h.done();
});

test("sidebar import backs up Dev and reopens it after copying", (t) => {
  const h = setup([]);
  t.after(h.done);
  const bin = path.join(h.root, "bin");
  for (const [name, command] of [["uname", "echo Darwin"], ["open", 'echo "$1" >"$HOME/reopened"']]) {
    const file = path.join(bin, name);
    put(file, `#!/bin/sh\n${command}\n`);
    chmodSync(file, 0o755);
  }
  const app = path.join(h.home, "Observatory Dev.app");
  mkdirSync(app, { recursive: true });
  const source = path.join(support(h.home), "desktop.json");
  const dest = path.join(support(h.home), "dev/desktop.json");
  put(source, "release");
  put(dest, "previous");
  const helper = readFileSync(script, "utf8").replace('APP="/Applications/', 'APP="$HOME/');
  const out = spawnSync("/bin/bash", ["-c", helper, "dev-app", "import-restart", "99999999"], {
    encoding: "utf8",
    env: { HOME: h.home, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin` },
  });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), "ready");
  assert.equal(readFileSync(source, "utf8"), "release");
  assert.equal(readFileSync(dest, "utf8"), "release");
  const backups = path.join(h.home, "Library/Application Support/Observatory Dev/import-backup");
  const [backup] = readdirSync(backups);
  assert.equal(readFileSync(path.join(backups, backup, "Application Support/desktop.json"), "utf8"), "previous");
  assert.equal(readFileSync(path.join(h.home, "reopened"), "utf8").trim(), app);
});
