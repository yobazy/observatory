// Whether another machine's Observatory answers, and in what words (S46,
// S47): one look at its `/alive` finds it connected, asleep (nothing
// answered) or server off (something answered, but not its Observatory);
// while a look is under way the machine is checking (the first look, or a
// Retry) or reconnecting (it was connected and the last look failed, so one
// more comes soon). Only asleep and server off are trouble: checking and
// reconnecting don't know yet.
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
  if (!h || byHand) return { state: "checking", probe: h?.probe, busy: true };
  return { ...h, busy: true };
}

/** The state a look leaves, and whether to look again soon: a machine that
 *  was connected gets one quick second look before it's called down. */
export function finished(h: Health | undefined, p: Probe): { health: Health; again: boolean } {
  if (p.state === "connected") return { health: { state: "connected", probe: p, busy: false }, again: false };
  if (h?.state === "connected") return { health: { state: "reconnecting", probe: p, busy: false }, again: true };
  return { health: { state: p.state, probe: p, busy: false }, again: false };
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
