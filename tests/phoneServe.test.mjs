// Settings › Machines › This Mac (S74): what the pane says about the
// phone's server, the code's countdown and the paired devices.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ago, canPair, countdown, deviceLine, OFFER_SECS, pairedWith, serveLine, serveNotes, sortDevices, updatesLine } from "../src/nebula/phoneServe.ts";

const base = {
  port: 7420,
  httpsPort: 7443,
  tailscale: "ok",
  tailscaleNote: null,
  dns: "mac.example.ts.net",
  owner: "me@example.com",
  service: { kind: "launchd", name: "dev.bazil.observatory.serve", present: true, ours: true, byScript: false, active: true, program: null },
  server: { kind: "observatory", name: "mac", version: "0.21.0" },
  reachable: "mac.example.ts.net:7443",
  funnel: false,
  httpsTaken: null,
  web: "/Users/me/Library/Application Support/Observatory/serve/web",
  updatesFrom: "https://pc.example.ts.net:7443",
  log: "~/Library/Logs/observatory-serve.log",
  on: true,
  stale: false,
};
const st = (over) => ({ ...base, ...over, service: { ...base.service, ...(over.service ?? {}) } });

describe("the switch's status line", () => {
  it("says Running and where the phone reaches it", () => {
    assert.deepEqual(serveLine(base), { tone: "up", text: "Running · reachable at mac.example.ts.net:7443" });
    assert.equal(canPair(base), true);
  });

  it("says what's wrong: Tailscale missing or logged out, not on the tailnet, the port taken, another login", () => {
    assert.equal(serveLine(st({ on: false, tailscale: "missing", server: { kind: "free" } })).text, "Off · Tailscale isn't installed: the phone reaches this Mac through it");
    assert.match(serveLine(st({ on: false, tailscale: "loggedOut", tailscaleNote: "NeedsLogin", server: { kind: "free" } })).text, /^Off · Tailscale isn't connected \(NeedsLogin\)/);
    const loggedOut = serveLine(st({ tailscale: "loggedOut", tailscaleNote: "Stopped", reachable: null }));
    assert.equal(loggedOut.tone, "down");
    assert.match(loggedOut.text, /^Running on this Mac, but tailscale isn't connected/);
    assert.equal(serveLine(st({ reachable: null, httpsTaken: "http://127.0.0.1:3000" })).text, "Running, but the tailnet's port 7443 goes to http://127.0.0.1:3000");
    assert.match(serveLine(st({ reachable: null })).text, /not on the tailnet yet/);
    assert.deepEqual(serveLine(st({ on: false, server: { kind: "taken" }, service: { present: false } })), { tone: "off", text: "Off · port 7420 is in use by another program" });
    assert.equal(serveLine(st({ server: { kind: "taken" } })).tone, "bad");
    assert.match(serveLine(st({ server: { kind: "otherOwner", said: "x" } })).text, /another tailnet login/);
    assert.equal(canPair(st({ reachable: null })), false);
  });

  it("says Starting with the log while launchd brings it up, and Off when it's off", () => {
    const starting = serveLine(st({ server: { kind: "free" } }));
    assert.equal(starting.tone, "checking");
    assert.match(starting.text, /^Starting… If it doesn't, its log: ~\/Library\/Logs\/observatory-serve.log/);
    assert.deepEqual(serveLine(st({ on: false, server: { kind: "free" }, service: { present: false } })), { tone: "off", text: "Off · the phone can't reach this Mac" });
    // One started by hand, not on the tailnet: turning this on adopts it.
    assert.match(serveLine(st({ on: false, reachable: null, service: { present: false } })).text, /^Off · an Observatory server already runs on port 7420: turning this on puts it on the tailnet as it is/);
  });

  it("notes an adopted server, Funnel, and a build with no web app", () => {
    assert.deepEqual(serveNotes(base), []);
    assert.match(serveNotes(st({ service: { byScript: true } }))[0].text, /scripts\/serve-mac\.sh; this switch looks after it now/);
    const old = serveNotes(st({ stale: true, service: { byScript: true } }));
    assert.match(old[0].text, /^Runs another build \(0\.21\.0\); the app swaps in its own when it starts/);
    assert.match(old[1].text, /serve-mac\.sh/);
    assert.deepEqual(serveNotes(st({ stale: true, server: { kind: "free" } })).filter((n) => /another build/.test(n.text)), []);
    assert.match(serveNotes(st({ leftToDev: true }))[0].text, /^Observatory Dev runs it, so this app leaves it be/);
    assert.deepEqual(serveNotes(st({ leftToDev: true, server: { kind: "free" } })), []);
    assert.match(serveNotes(st({ service: { kind: "systemd", name: "observatory-serve.service", ours: false } }))[0].text, /set up by hand/);
    assert.match(serveNotes(st({ service: { present: false } }))[0].text, /Started outside this switch/);
    const funnel = serveNotes(st({ funnel: true }));
    assert.equal(funnel[0].tone, "warn");
    assert.match(funnel[0].text, /tailscale funnel --https=7443 off/);
    assert.match(serveNotes(st({ web: null }))[0].text, /only the iPhone app connects/);
  });
});

describe("the pairing code and the devices", () => {
  it("counts the code down in minutes and seconds, then it's gone", () => {
    const now = 1_000_000_000_000;
    assert.equal(countdown(now / 1000 + 600, now), "10:00");
    assert.equal(countdown(now / 1000 + 61, now + 500), "1:00");
    assert.equal(countdown(now / 1000 + 9, now), "0:09");
    assert.equal(countdown(now / 1000, now), null);
  });

  it("says when each device paired and was last seen, newest first", () => {
    const now = Date.UTC(2026, 11, 12, 12) / 1000;
    const nowMs = now * 1000;
    assert.equal(ago(now - 30, nowMs), "just now");
    assert.equal(ago(now - 300, nowMs), "5 min ago");
    assert.equal(ago(now - 3 * 3600, nowMs), "3 h ago");
    assert.equal(ago(now - 30 * 3600, nowMs), "yesterday");
    assert.equal(ago(now - 4 * 86400, nowMs), "4 days ago");
    assert.match(ago(now - 40 * 86400, nowMs), /2026/);
    assert.equal(ago(0, nowMs), "never");
    const list = [
      { id: "a", name: "Old iPad", created: now - 9 * 86400, lastSeen: now - 8 * 86400, notifications: false },
      { id: "b", name: "iPhone", created: now - 86400 * 3, lastSeen: now - 60, notifications: true },
      { id: "c", name: "New", created: now - 120, lastSeen: 0, notifications: false },
    ];
    assert.deepEqual(sortDevices(list).map((d) => d.id), ["b", "c", "a"]);
    assert.equal(deviceLine(list[1], nowMs), "paired 3 days ago · last seen 1 min ago · notifications on");
    assert.equal(deviceLine(list[2], nowMs), "paired 2 min ago · not seen since");
  });

  it("puts a code away once a phone pairs with it", () => {
    const made = 1_800_000_000;
    const old = { id: "a", name: "Old", created: made - 5, lastSeen: made, notifications: false };
    const fresh = { id: "b", name: "iPhone", created: made + 40, lastSeen: made + 40, notifications: false };
    assert.equal(pairedWith([old], made), null);
    assert.equal(pairedWith([old, fresh], made).name, "iPhone");
    assert.equal(OFFER_SECS, 600);
  });

  it("says where the phone's updates come from, read-only", () => {
    assert.match(updatesLine(base), /from pc \(https:\/\/pc\.example\.ts\.net:7443\)/);
    assert.match(updatesLine(st({ updatesFrom: null })), /pc isn't on this tailnet/);
  });
});
