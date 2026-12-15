// Whether another machine's Observatory answers, and in what words (S46,
// S47): one look at its `/alive` finds it connected, asleep (nothing
// answered) or server off (something answered, but not its Observatory);
// while a look is under way the machine is checking (the first look, or a
// Retry) or reconnecting (it was connected and the last look failed, so one
// more comes soon). Only asleep and server off are trouble: checking and
// reconnecting don't know yet. Each look leaves the time it finished
// (`checkedAt`) and, when the machine answered, the time it was last seen
// (`seenAt`), so a machine row says "Checked at 12:12 AM", and one that's
// been unreachable over a day "Seen Dec 14" (S135).
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/runtime/hosts/connections/runtime-host-connection-state.ts
// (the states, and only a verdict of down earning the warning look).
// Kept free of React and Tauri so the tests can run it.

/** What one look found: machine_window.rs `MachineCheck`, or `probeWeb`. */
export type Probe =
  | { state: "connected"; name?: string; version?: string }
  | { state: "asleep"; detail: string }
  | { state: "server_off"; detail: string };

export type MachineState = "checking" | "connected" | "reconnecting" | "asleep" | "server_off";

export interface Health {
  state: MachineState;
  /** The last look's answer, once there is one. */
  probe?: Probe;
  /** A look is under way. */
  busy: boolean;
  /** When the last look finished (ms). */
  checkedAt?: number;
  /** When a look last found it answering (ms); machineWatch.ts keeps it
   *  across restarts. */
  seenAt?: number;
}

/** Long enough for a phone on cellular; a sleeping Mac never answers. */
export const PROBE_MS = 5000;
export const RECHECK_MS = 30_000;
/** After a connected machine stops answering, the next look comes this soon. */
export const RECONNECT_MS = 5000;

export const isTrouble = (s: MachineState) => s === "asleep" || s === "server_off";

/** Whether a machine offers Retry rather than Open: it's down, or a Retry
 *  of one that was down is still looking. */
export function offersRetry(h: Health | undefined): boolean {
  if (!h) return false;
  return isTrouble(h.state) || (h.state === "checking" && !!h.probe && h.probe.state !== "connected");
}

/** The state while a look runs. A Retry, or the very first look, shows
 *  checking; a routine recheck keeps what's shown so chips don't flicker. */
export function started(h: Health | undefined, byHand: boolean): Health {
  if (!h || byHand) return { ...h, state: "checking", probe: h?.probe, busy: true };
  return { ...h, busy: true };
}

/** The state a look that finished at `now` leaves, and whether to look
 *  again soon: a machine that was connected gets one quick second look
 *  before it's called down. */
export function finished(h: Health | undefined, p: Probe, now: number): { health: Health; again: boolean } {
  const times = { checkedAt: now, ...(p.state === "connected" ? { seenAt: now } : h?.seenAt ? { seenAt: h.seenAt } : {}) };
  if (p.state === "connected") return { health: { state: "connected", probe: p, busy: false, ...times }, again: false };
  if (h?.state === "connected") return { health: { state: "reconnecting", probe: p, busy: false, ...times }, again: true };
  return { health: { state: p.state, probe: p, busy: false, ...times }, again: false };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 24 * 60 * 60 * 1000;

/** "12:12 AM", or "00:12" on a 24-hour clock. */
function timeWords(at: Date, h24: boolean): string {
  const h = at.getHours();
  const m = String(at.getMinutes()).padStart(2, "0");
  return h24 ? `${String(h).padStart(2, "0")}:${m}` : `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

const dayWords = (at: Date) => `${MONTHS[at.getMonth()]} ${at.getDate()}`;

/** When a machine was last looked at, for the line beside it: "Checked at
 *  12:12 AM" (with its day when that wasn't today), and for one that's been
 *  unreachable over a day, when it last answered first: "Seen Dec 14 ·
 *  checked at 12:12 AM". Nothing before the first look. */
export function checkedWords(h: Health | undefined, now: number, h24 = false): string {
  if (!h?.checkedAt) return "";
  const at = new Date(h.checkedAt);
  const when = new Date(now).toDateString() === at.toDateString() ? `at ${timeWords(at, h24)}` : `${dayWords(at)} at ${timeWords(at, h24)}`;
  const down = !!h.probe && h.probe.state !== "connected";
  if (down && h.seenAt && now - h.seenAt > DAY_MS) return `Seen ${dayWords(new Date(h.seenAt))} · checked ${when}`;
  return `Checked ${when}`;
}

/** When each machine was last seen, by address, as kept between runs: a
 *  missing, broken or odd record reads as nothing seen. */
export function readSeen(text: string | null): Record<string, number> {
  try {
    const j = JSON.parse(text ?? "{}") as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    return Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === "number" && Number.isFinite(v) && v > 0));
  } catch {
    return {};
  }
}

/** What a chip adds after the name; nothing when all is well. */
export function stateLabel(s: MachineState): string {
  return s === "server_off" ? "server off" : s === "connected" ? "" : s;
}

const sentence = (s: string) => (s ? `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."}` : "");

/** The hover text: the state in plain words, then what the last look saw. */
export function explain(name: string, h: Health | undefined): string {
  const p = h?.probe;
  const seen = p && p.state !== "connected" ? ` ${sentence(p.detail)}` : "";
  switch (h?.state ?? "checking") {
    case "checking":
      return `Checking whether ${name} answers…`;
    case "connected": {
      const v = p?.state === "connected" && p.version ? ` (Observatory ${p.version})` : "";
      return `${name} is answering${v}.`;
    }
    case "reconnecting":
      return `${name} stopped answering. Checking again…${seen}`;
    case "asleep":
      return `${name} didn't answer: it may be asleep or off the tailnet.${seen}`;
    case "server_off":
      return `${name} answered, but not as a working Observatory: its server may be off.${seen}`;
  }
}

/** The answer of a server's `/alive`: Observatory says what it is, an older
 *  one just "ok". */
export function readAlive(text: string): Probe {
  if (text.trim() === "ok") return { state: "connected" };
  try {
    const j = JSON.parse(text) as { app?: unknown; name?: unknown; version?: unknown };
    if (j?.app === "observatory") {
      return {
        state: "connected",
        ...(typeof j.name === "string" ? { name: j.name } : {}),
        ...(typeof j.version === "string" ? { version: j.version } : {}),
      };
    }
  } catch {
    // Not JSON: someone else's page.
  }
  return { state: "server_off", detail: "something answered, but not Observatory" };
}

/** A fetch that gives up after `ms`; null when it ran out of time. */
async function timed(fetcher: typeof fetch, url: string, init: RequestInit, ms: number): Promise<Response | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetcher(url, { ...init, cache: "no-store", signal: ctl.signal });
  } catch (e) {
    if (ctl.signal.aborted) return null;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** One look from a web page, which may read `/alive` only when the other
 *  server lists this page's address as a peer (CORS). When that read fails,
 *  a no-cors request still tells "something answered" from "nothing did". */
export async function probeWeb(url: string, fetcher: typeof fetch = fetch, ms = PROBE_MS): Promise<Probe> {
  const asleep: Probe = { state: "asleep", detail: `no answer in ${Math.round(ms / 1000)} seconds` };
  try {
    const res = await timed(fetcher, `${url}/alive`, {}, ms);
    if (!res) return asleep;
    if (!res.ok) return { state: "server_off", detail: `it answered with HTTP ${res.status}` };
    return readAlive(await res.text());
  } catch {
    try {
      const res = await timed(fetcher, `${url}/alive`, { mode: "no-cors" }, ms);
      if (!res) return asleep;
      return {
        state: "server_off",
        detail: "it answered, but not to this page: its server may be off, or it doesn't list this machine with --peer",
      };
    } catch {
      return { state: "asleep", detail: "the connection failed" };
    }
  }
}
