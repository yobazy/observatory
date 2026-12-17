// Settings › Machines › This Mac (S74), its words: what the switch's status
// says, the pairing code's countdown, and the paired devices' lines. The
// facts come from Rust (phone_serve/, `phone_serve_status`); this is pure,
// so tests/phoneServe.test.mjs runs it under Node.

export type Probe =
  | { kind: "free" }
  | { kind: "observatory"; name: string; version: string }
  | { kind: "otherOwner"; said: string }
  | { kind: "taken" };

export interface ServeStatus {
  port: number;
  httpsPort: number;
  tailscale: "ok" | "missing" | "loggedOut" | "error";
  tailscaleNote: string | null;
  dns: string | null;
  owner: string | null;
  service: { kind: "launchd" | "systemd" | "none"; name: string; present: boolean; ours: boolean; byScript: boolean; active: boolean; program: string | null };
  server: Probe | null;
  reachable: string | null;
  funnel: boolean;
  httpsTaken: string | null;
  web: string | null;
  updatesFrom: string | null;
  log: string;
  on: boolean;
  /** Runs another build than this app's: the app hands it to its own. */
  stale: boolean;
  /** Observatory Dev's binary runs it, and this released app leaves it be. */
  leftToDev?: boolean;
}

export type Tone = "up" | "down" | "checking" | "bad" | "off";

export const isRunning = (s: ServeStatus) => s.server?.kind === "observatory";
/** A phone can pair: the server runs and the tailnet reaches it. */
export const canPair = (s: ServeStatus) => isRunning(s) && !!s.reachable && s.tailscale === "ok";

function tailscaleWords(s: ServeStatus): string | null {
  if (s.tailscale === "missing") return "Tailscale isn't installed: the phone reaches this Mac through it";
  if (s.tailscale === "loggedOut") return `Tailscale isn't connected${s.tailscaleNote ? ` (${s.tailscaleNote})` : ""}: log in to it`;
  if (s.tailscale === "error") return `Tailscale isn't answering${s.tailscaleNote ? `: ${s.tailscaleNote}` : ""}`;
  return null;
}

/** The line under the switch. */
export function serveLine(s: ServeStatus): { tone: Tone; text: string } {
  const server = s.server;
  if (server?.kind === "otherOwner") return { tone: "bad", text: `Port ${s.port} has an Observatory server for another tailnet login` };
  if (!s.on) {
    const ts = tailscaleWords(s);
    if (ts) return { tone: "off", text: `Off · ${ts}` };
    if (server?.kind === "taken") return { tone: "off", text: `Off · port ${s.port} is in use by another program` };
    if (server?.kind === "observatory") return { tone: "off", text: `Off · an Observatory server already runs on port ${s.port}: turning this on puts it on the tailnet as it is` };
    return { tone: "off", text: "Off · the phone can't reach this Mac" };
  }
  if (server?.kind === "observatory") {
    if (s.reachable && s.tailscale === "ok") return { tone: "up", text: `Running · reachable at ${s.reachable}` };
    const ts = tailscaleWords(s);
    if (ts) return { tone: "down", text: `Running on this Mac, but ${ts.charAt(0).toLowerCase()}${ts.slice(1)}` };
    if (s.httpsTaken) return { tone: "down", text: `Running, but the tailnet's port ${s.httpsPort} goes to ${s.httpsTaken}` };
    return { tone: "down", text: "Running on this Mac only: not on the tailnet yet. Turn it off and on." };
  }
  if (server?.kind === "taken") return { tone: "bad", text: `Port ${s.port} is in use by another program` };
  // On, but nothing answers: launchd or systemd is (re)starting it.
  return { tone: "checking", text: `Starting…${s.log ? ` If it doesn't, its log: ${s.log}` : ""}` };
}

/** Lines under it: who started it, Funnel, no web app. */
export function serveNotes(s: ServeStatus): { tone: "info" | "warn"; text: string }[] {
  const out: { tone: "info" | "warn"; text: string }[] = [];
  if (s.funnel && s.reachable) {
    out.push({
      tone: "warn",
      text: `Funnel is on for ${s.reachable}, which opens it to the internet. Turn it off: tailscale funnel --https=${s.reachable.split(":")[1] ?? 443} off`,
    });
  }
  if (s.stale && s.server?.kind === "observatory") {
    out.push({ tone: "info", text: `Runs another build (${s.server.version || "unknown version"}); the app swaps in its own when it starts, or turn this off and on.` });
  }
  if (s.leftToDev && isRunning(s)) {
    out.push({ tone: "info", text: "Observatory Dev runs it, so this app leaves it be. Turn this off and on to run it from this app instead." });
  }
  if (s.service.present && s.service.byScript) out.push({ tone: "info", text: "Started by scripts/serve-mac.sh; this switch looks after it now." });
  else if (s.service.present && !s.service.ours) out.push({ tone: "info", text: `${s.service.name}, set up by hand, runs it; the switch leaves it alone.` });
  else if (!s.service.present && isRunning(s)) out.push({ tone: "info", text: `Started outside this switch (port ${s.port}); it's used as it is, and turning this off only takes it off the tailnet.` });
  if (!s.web && !(s.on && !s.service.ours)) {
    out.push({
      tone: "info",
      text: "This build has no web app beside it, so only the iPhone app connects; Safari gets a note. scripts/serve-mac.sh once, or npm run build:web in a clone, adds it.",
    });
  }
  return out;
}

/** What the switch is about to do, while it does it. */
export const busyText = (turningOn: boolean) => (turningOn ? "Starting the server and putting it on the tailnet…" : "Stopping it…");

/** How long a code from `POST /pair/offer` lasts (devices.rs's OFFER_TTL). */
export const OFFER_SECS = 600;

/** `9:58` left of a code that expires at `expires` (Unix seconds); null once gone. */
export function countdown(expires: number, nowMs: number): string | null {
  const left = Math.floor(expires - nowMs / 1000);
  if (left <= 0) return null;
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

export interface PairedDevice {
  id: string;
  name: string;
  /** Unix seconds. */
  created: number;
  lastSeen: number;
  notifications: boolean;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", else the date. */
export function ago(secs: number, nowMs: number): string {
  if (!secs) return "never";
  const d = Math.max(0, nowMs / 1000 - secs);
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  if (d < 2 * 86400) return "yesterday";
  if (d < 7 * 86400) return `${Math.floor(d / 86400)} days ago`;
  return new Date(secs * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** The device that paired since `since` (Unix seconds): a code made then is used up. */
export const pairedWith = (list: PairedDevice[], since: number) =>
  list.filter((d) => d.created >= since).sort((a, b) => b.created - a.created)[0] ?? null;

/** The newest seen first. */
export const sortDevices = (list: PairedDevice[]) => [...list].sort((a, b) => (b.lastSeen || b.created) - (a.lastSeen || a.created) || a.name.localeCompare(b.name));

export function deviceLine(d: PairedDevice, nowMs: number): string {
  const parts = [`paired ${ago(d.created, nowMs)}`, d.lastSeen ? `last seen ${ago(d.lastSeen, nowMs)}` : "not seen since"];
  if (d.notifications) parts.push("notifications on");
  return parts.join(" · ");
}

/** Where the iPhone app takes its updates from: fixed in its build. */
export function updatesLine(s: ServeStatus): string {
  return s.updatesFrom
    ? `The iPhone app takes its updates from pc (${s.updatesFrom}), the address it was built with. This Mac doesn't serve them, so this switch doesn't change them.`
    : "The iPhone app takes its updates from the address it was built with (pc's, normally). pc isn't on this tailnet, so this Mac can't say where.";
}

export const UPDATES_README = "https://github.com/yobazy/observatory/blob/main/mobile/README.md#updates-over-the-air";
