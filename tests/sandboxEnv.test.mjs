// scripts/sandbox.sh in a thread that inherited the live dev app's own
// environment: none of it reaches the sandbox's daemon or its app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const LEAKED = {
  OBSERVATORY_CONTROL: "/live/live-control.sock",
  OBSERVATORY_DEV_PORT: "1440",
  TAURI_CONFIG: '{"bundle":{"icon":["icons/dev/32x32.png"]}}',
  CARGO_MANIFEST_DIR: "/live/src-tauri",
  CARGO_PKG_NAME: "observatory",
  CARGO_TARGET_DIR: "/main/src-tauri/target",
  npm_config_local_prefix: "/live",
  NEBULA_CONFIG_FILE: "/dotfiles/nebula.json",
};

/** Run sandbox.sh with a stand-in nebula and app that write down their environment. */
function sandbox(args, env) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sandbox-env-")));
  const [bin, home, own] = ["bin", "home", "own"].map((d) => path.join(root, d));
  for (const d of [bin, home, own]) mkdirSync(d);
  const out = path.join(root, "env");
  const bind = `import os, socket; socket.socket(socket.AF_UNIX).bind(os.environ["NEBULA_RUNTIME_DIR"] + "/daemon.sock")`;
  writeFileSync(path.join(bin, "nebula"), `#!/bin/sh\n[ "$1" = daemon ] || exit 0\nenv >"${out}"\npython3 -c '${bind}'\n`);
  writeFileSync(path.join(bin, "app"), `#!/bin/sh\nenv >"${out}"\n`);
  for (const f of ["nebula", "app"]) chmodSync(path.join(bin, f), 0o755);
  const r = spawnSync("/bin/bash", ["scripts/sandbox.sh", ...args], {
    encoding: "utf8",
    env: { HOME: home, PATH: `${bin}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`, NEBULA_SANDBOX: own, ...env },
  });
  const seen = existsSync(out)
    ? Object.fromEntries(readFileSync(out, "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]))
    : null;
  const runtime = readFileSync(path.join(own, "runtime-dir"), "utf8").trim();
  rmSync(runtime, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
  return { r, seen, runtime };
}

test("the sandbox's daemon starts without the live app's environment", () => {
  const { r, seen, runtime } = sandbox(["start"], { ...LEAKED, npm_config_cache: "/data/npm" });
  assert.ok(seen, r.stderr);
  assert.equal(seen.OBSERVATORY_CONTROL, `${runtime}/control.sock`);
  assert.equal(seen.NEBULA_RUNTIME_DIR, runtime);
  assert.equal(seen.npm_config_cache, "/data/npm");
  for (const name of Object.keys(LEAKED).filter((n) => n !== "OBSERVATORY_CONTROL")) assert.equal(seen[name], undefined, name);
});

test("the sandbox's app keeps its own port and a target folder you chose", () => {
  const { r, seen, runtime } = sandbox(["run-app", "app"], { ...LEAKED, OBSERVATORY_DEV_PORT: "1431", CARGO_TARGET_DIR: "/data/target" });
  assert.ok(seen, r.stderr);
  assert.equal(seen.OBSERVATORY_CONTROL, `${runtime}/control.sock`);
  assert.equal(seen.OBSERVATORY_DEV_PORT, "1431");
  assert.equal(seen.CARGO_TARGET_DIR, "/data/target");
  assert.equal(seen.TAURI_CONFIG, undefined);
});

test("the phone server's own port isn't the sandbox's", () => {
  const { seen } = sandbox(["run-app", "app"], { OBSERVATORY_SERVE_UNIT: "observatory-serve", OBSERVATORY_SERVE_PORT: "7420" });
  assert.notEqual(seen.OBSERVATORY_SERVE_PORT, "7420");
  const chosen = sandbox(["run-app", "app"], { OBSERVATORY_SERVE_PORT: "7555" });
  assert.equal(chosen.seen.OBSERVATORY_SERVE_PORT, "7555");
});

test("a port only IPv6 listens on is taken", async (t) => {
  const server = createServer();
  const listening = await new Promise((ok) => server.once("error", () => ok(false)).listen(0, "::1", () => ok(true)));
  if (!listening) return t.skip("no IPv6 here");
  const { port } = server.address();
  const taken = readFileSync("scripts/sandbox.sh", "utf8").match(/^port_taken\(\) .*$/m)[0];
  const check = (p) => spawnSync("/bin/bash", ["-c", `${taken}\nport_taken ${p}`]).status === 0;
  // spawnSync holds up this process, but the kernel takes the connection.
  assert.equal(check(port), true);
  await new Promise((ok) => server.close(ok));
  assert.equal(check(port), false);
});
