// Why a thread is waiting, from the agent CLI itself. Claude Code, Codex and
// others write their state into the terminal as an OSC 7501 sequence ("the
// Program Status Protocol"): `ESC ] 7501 ; state=blocked:kind=permission:
// msg=<base64> BEL`, with a short line of what they're doing. They only do
// it once the terminal has answered the `ESC ] 7501 ; ?` probe, which the app
// answers through nebula's SendInput (programStatusWatch.ts).
//
// This file is the pure part: the scanner (safe across chunk boundaries),
// the parser, the reply, and the rules that merge it with nebula's own
// status: nebula wins; a report fills in the reason and the one-line message;
// a report takes over when nebula has said nothing new for 2 minutes. Also
// the two stuck rules: "working" with no activity for 30 minutes reads as
// quiet, and an Escape that interrupted a turn ends "working". Kept free of
// the app so its tests run under plain Node.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/program-status/{protocol,osc-scanner}.ts,
// src/main/agent-hooks/server/program-status/hook-precedence.ts,
// src/shared/agent-status/contracts/agent-status-freshness.ts,
// src/shared/agent-status/lifecycle/agent-interrupt-intent.ts
import type { AgentStatus } from "./types";

export const OSC_PREFIX = "\x1b]7501;";
export const PROGRAM_STATES = ["idle", "working", "done", "blocked", "error"] as const;
export const BLOCK_KINDS = ["permission", "question", "auth"] as const;
export type ProgramState = (typeof PROGRAM_STATES)[number];
export type BlockKind = (typeof BLOCK_KINDS)[number];

/** What the terminal answers the probe with: the states and kinds it reads. */
export const PROBE_REPLY = `${OSC_PREFIX}?:states=${PROGRAM_STATES.join(",")}:kinds=${BLOCK_KINDS.join(",")}\x1b\\`;

/** A whole sequence is at most 4096 bytes. */
export const MAX_BODY = 4096 - OSC_PREFIX.length - 2;
const MAX_MSG = 2048;
const MAX_TITLE = 192;
const MAX_KEY = 16;

export interface ProgramReport {
  state: ProgramState | "clear";
  kind?: BlockKind;
  msg?: string;
  title?: string;
  /** A sub-task's report (`a/b`); the root report has none. */
  id?: string;
  progress?: number;
}

const KEY = /^[a-z]+$/;
const VALUE = /^[A-Za-z0-9_.,+/=-]*$/;
const ID_PART = /^[A-Za-z0-9_.+-]{1,32}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** Base64 of UTF-8 text, or null when it isn't, holds a control character,
 *  or is longer than `max` characters. */
function text64(v: string, max: number): string | null {
  let bin: string;
  try {
    bin = atob(v);
  } catch {
    return null;
  }
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (CONTROL.test(s) || s.length > max) return null;
  return s;
}

/** One sequence's body: "probe", a report, or null when it's unusable. A
 *  malformed pair is skipped; a bad state, id, msg or title drops it all. */
export function parseBody(body: string): ProgramReport | "probe" | null {
  if (body.trim() === "?") return "probe";
  if (body.length > MAX_BODY) return null;
  const fields = new Map<string, string>();
  for (const pair of body.split(":")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const k = pair.slice(0, eq);
    const v = pair.slice(eq + 1);
    if (k.length > MAX_KEY || !KEY.test(k) || !VALUE.test(v)) continue;
    fields.set(k, v);
  }
  const state = fields.get("state");
  if (state !== "clear" && !PROGRAM_STATES.includes(state as ProgramState)) return null;
  const out: ProgramReport = { state: state as ProgramReport["state"] };
  const id = fields.get("id");
  if (id !== undefined) {
    const parts = id.split("/");
    if (id.length > 128 || parts.length > 8 || !parts.every((p) => ID_PART.test(p))) return null;
    out.id = id;
  }
  const kind = fields.get("kind");
  if (state === "blocked" && BLOCK_KINDS.includes(kind as BlockKind)) out.kind = kind as BlockKind;
  for (const [key, max] of [["msg", MAX_MSG], ["title", MAX_TITLE]] as const) {
    const raw = fields.get(key);
    if (raw === undefined) continue;
    const t = text64(raw, max);
    if (t === null) return null;
    if (t.trim()) out[key] = t.trim();
  }
  const progress = fields.get("progress")?.match(/^0*(\d{1,3})$/);
  if (progress && (state === "working" || state === "blocked")) out.progress = Math.min(100, Number(progress[1]));
  return out;
}

export type ScanEvent =
  | { type: "report"; report: ProgramReport }
  | { type: "probe" }
  /** OSC 133;A: the shell or CLI drew a new prompt. */
  | { type: "prompt" }
  /** RIS (ESC c): the terminal was reset. */
  | { type: "reset" };

const PROMPT = "\x1b]133;A";

/** Bytes as a string of one char per byte, as the scanner reads them: the
 *  sequences are ASCII, and a UTF-8 character split across chunks can't
 *  break anything this way. */
export function latin1(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
}

/** A scanner for one terminal's output: feed it each chunk in order, and it
 *  returns the sequences that ended in it. A sequence split across chunks
 *  is carried over; one longer than the cap is dropped. */
export function createScanner(): (chunk: string) => ScanEvent[] {
  let pending = "";
  return (chunk: string) => {
    const s = pending + chunk;
    pending = "";
    const out: ScanEvent[] = [];
    let i = 0;
    for (;;) {
      const esc = s.indexOf("\x1b", i);
      if (esc < 0) break;
      const head = s.slice(esc, esc + OSC_PREFIX.length);
      // Could still grow into a marker: keep it for the next chunk.
      if (esc + head.length === s.length && (OSC_PREFIX.startsWith(head) || PROMPT.startsWith(head) || head === "\x1b")) {
        pending = head;
        break;
      }
      if (s[esc + 1] === "c") {
        out.push({ type: "reset" });
        i = esc + 2;
        continue;
      }
      if (s.startsWith(PROMPT, esc)) {
        const after = s[esc + PROMPT.length];
        if (after === undefined) {
          pending = s.slice(esc);
          break;
        }
        if (after === "\x07" || after === "\x1b" || after === ";") out.push({ type: "prompt" });
        i = esc + PROMPT.length;
        continue;
      }
      if (!s.startsWith(OSC_PREFIX, esc)) {
        i = esc + 1;
        continue;
      }
      const bodyStart = esc + OSC_PREFIX.length;
      let end = -1;
      let next = -1;
      let aborted = false;
      let incomplete = false;
      const limit = Math.min(s.length, bodyStart + MAX_BODY + 1);
      for (let j = bodyStart; j < limit; j++) {
        const c = s.charCodeAt(j);
        if (c === 0x07) {
          end = j;
          next = j + 1;
        } else if (c === 0x18 || c === 0x1a) {
          end = j;
          next = j + 1;
          aborted = true;
        } else if (c === 0x1b) {
          if (j + 1 >= s.length) {
            incomplete = true;
            break;
          }
          end = j;
          // ST ends it; any other ESC ends it too and starts what follows.
          next = s[j + 1] === "\\" ? j + 2 : j;
        } else continue;
        break;
      }
      if (end < 0) {
        if (incomplete || s.length - bodyStart <= MAX_BODY) {
          pending = s.slice(esc);
          break;
        }
        // Over the cap without an end: drop it and read on after the prefix.
        i = bodyStart;
        continue;
      }
      i = next;
      if (aborted) continue;
      const parsed = parseBody(s.slice(bodyStart, end));
      if (parsed === "probe") out.push({ type: "probe" });
      else if (parsed) out.push({ type: "report", report: parsed });
    }
    return out;
  };
}

// ---- merging it with nebula's status ----

/** Why a thread shows as it does, beyond nebula's status. */
export type Reason = BlockKind | "error" | "quiet" | "interrupted";

/** A report kept for a thread, from its terminal (`osc`) or from
 *  Observatory's own Claude Code hooks (`hook`), with when it came. */
export interface Live {
  state: ProgramState;
  kind?: BlockKind;
  msg?: string;
  at: number;
  source: "osc" | "hook";
}

/** nebula says nothing new for this long, and a newer report takes over. */
export const TAKEOVER_MS = 2 * 60_000;
/** Working with no new activity for this long reads as quiet. */
export const QUIET_MS = 30 * 60_000;
/** After an Escape or Ctrl-C, how long to wait before checking the turn
 *  really stopped. */
export const INTERRUPT_SETTLE_MS = 600;
/** A report fills in the reason for a status that changed a little after
 *  it, since nebula's hook and the terminal race. */
const SLACK_MS = 5_000;

const STATUS_OF: Record<ProgramState, AgentStatus> = {
  working: "running",
  blocked: "needs_feedback",
  done: "finished",
  idle: "finished",
  error: "finished",
};

export function statusOf(state: ProgramState): AgentStatus {
  return STATUS_OF[state];
}

/** The report to go by: a hook's over the terminal's, unless the hook has
 *  been silent for 2 minutes and the terminal has said something since. */
export function pickLive(hook: Live | undefined, osc: Live | undefined): Live | undefined {
  if (!hook) return osc;
  if (!osc) return hook;
  return osc.at > hook.at && osc.at - hook.at >= TAKEOVER_MS ? osc : hook;
}

export interface Shown {
  status: AgentStatus;
  reason: Reason | null;
  msg: string | null;
  /** The report overrode nebula's status. */
  takeover: boolean;
}

/** What to show for a thread: nebula's status, with the reason and line a
 *  report adds when it agrees, or the report's status when they disagree
 *  and the report is newer: a hook's at once, the terminal's once nebula
 *  has been silent for 2 minutes. */
export function shown(
  a: { status: AgentStatus; status_changed_at: number; alive: boolean },
  live: Live | undefined,
  now: number,
): Shown {
  const base: Shown = { status: a.status, reason: null, msg: null, takeover: false };
  // Only "working" goes stale: a thread that said it's waiting on you, done
  // or failed still is, however long ago it said so.
  const stale = live?.state === "working" && now - live.at >= QUIET_MS;
  if (!live || live.at < a.status_changed_at - SLACK_MS || stale) return base;
  const theirs = statusOf(live.state);
  const reason: Reason | null = live.state === "blocked" ? (live.kind ?? null) : live.state === "error" ? "error" : null;
  if (theirs === a.status) return { ...base, reason, msg: live.msg ?? null };
  const open = a.alive && (a.status === "running" || a.status === "needs_feedback" || a.status === "finished");
  // A hook is as sure as nebula's own: newer than its news, it holds at once.
  const waited = live.source === "hook" || now - a.status_changed_at >= TAKEOVER_MS;
  if (open && live.at > a.status_changed_at && waited) {
    return { status: theirs, reason, msg: live.msg ?? null, takeover: true };
  }
  return base;
}

/** When to date a report read off the terminal. OSC 7501 carries no time
 *  of its own, so a live one is dated now; one from the past (replayed
 *  scrollback, or the first output tail read after launch) is dated no
 *  later than nebula's last status change: it may add its reason to that
 *  status, but never takes over from it as if it were news. */
export function reportTime(past: boolean, now: number, changedAt: number | undefined): number {
  return past ? Math.min(now, changedAt ?? 0) : now;
}

/** Whether a working thread has been quiet long enough to stop reading as
 *  working: nothing from nebula, its terminal or its hooks for 30 minutes. */
export function isQuiet(status: AgentStatus, lastActivity: number, now: number): boolean {
  return status === "running" && now - lastActivity >= QUIET_MS;
}

/** The keys that interrupt a turn: a lone Escape, or Ctrl-C. */
export function isInterruptKey(data: string): boolean {
  return data === "\x1b" || data === "\x03";
}

/** Whether the screen after an interrupt key says the turn stopped: Claude
 *  Code prints "Interrupted", Codex "interrupted". A key that only closed a
 *  menu leaves no such line, so it doesn't count. */
export function screenSaysInterrupted(lines: string[]): boolean {
  // Only the bottom few rows: an "Interrupted" further up is an earlier turn's.
  return lines.slice(-6).some((l) => /\binterrupted\b/i.test(l));
}

const REASON_TEXT: Record<Reason, string> = {
  permission: "needs permission",
  question: "has a question",
  auth: "needs sign-in",
  error: "error",
  quiet: "quiet 30m+",
  interrupted: "interrupted",
};

export function reasonText(r: Reason): string {
  return REASON_TEXT[r];
}

/** The one-line message as shown: one line, at most `max` characters. */
export function oneLine(msg: string, max = 120): string {
  const s = msg.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** A status shown over the daemon's (programStatusWatch.ts). */
export interface StatusOverride {
  /** The daemon's status and status_changed_at it was set against. */
  from: AgentStatus;
  since: number;
  status: AgentStatus;
  reason: Reason | null;
  /** When it was set: activity after this lets a quiet one go. */
  at: number;
}
