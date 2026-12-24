// Wires programStatus.ts to the app: reads OSC 7501 out of every agent's
// output (the live stream for threads the app is attached to, the output
// tail every few seconds for the rest), answers the probe so the CLI starts
// reporting, keeps each thread's latest report in `live`, and shows a status
// over the daemon's (`overrides`) when a report takes over or an Escape
// interrupted its turn. A working thread silent for 30 minutes is labelled
// `quiet`, and only labelled: it still counts as working.
//
// The probe can only be answered while the app is attached to the thread
// when its CLI starts (a thread you open, or start from New task); one that
// starts unseen never hears the answer and never reports. nebula answering
// the probe itself would cover those (see NOTES: needs a nebula change).
import { useEffect } from "react";
import { isAttached, isPreview, sendInput, statusChanged, tailOutput } from "./client";
import { onAnyInput, onAnyPty } from "./taps";
import { readScreen } from "./screen";
import { getState, setState } from "./store";
import type { StatusOverride } from "./programStatus";
import {
  createScanner,
  INTERRUPT_SETTLE_MS,
  isInterruptKey,
  isQuiet,
  latin1,
  pickLive,
  PROBE_REPLY,
  reportTime,
  screenSaysInterrupted,
  shown,
  type Live,
  type ProgramReport,
  type ScanEvent,
} from "./programStatus.ts";
import type { Agent, PtyChunk } from "./types";

const POLL_MS = 5_000;
const TAIL_BYTES = 16_384;
/** A pause between ticks this long means the app was asleep. */
const WAKE_GAP_MS = 5 * 60_000;

/** Per agent: its scanner, the output position read up to, when its
 *  output last moved, and whether a report was read off it live. */
const feeds = new Map<string, { scan: (s: string) => ScanEvent[]; end: number; activity: number; heard?: boolean }>();

function feedOf(id: string) {
  let f = feeds.get(id);
  if (!f) {
    f = { scan: createScanner(), end: -1, activity: 0 };
    feeds.set(id, f);
  }
  return f;
}

function setLive(id: string, source: "osc" | "hook", live: Live | null) {
  setState((s) => {
    const was = s.live[id] ?? {};
    const next = { ...was };
    if (live) next[source] = live;
    else delete next[source];
    return { live: { ...s.live, [id]: next } };
  });
}

/** A report from a hook (statusHooks.ts) or the terminal. */
export function noteReport(id: string, source: "osc" | "hook", r: ProgramReport, at = Date.now(), fresh = true) {
  // Sub-task reports (an `id`) don't speak for the thread.
  if (r.id) return;
  if (r.state === "clear") return setLive(id, source, null);
  setLive(id, source, { state: r.state, kind: r.kind, msg: r.msg, at, source });
  if (fresh) touch(id, at);
}

/** Something happened in the thread: a quiet one isn't quiet any more. */
export function touch(id: string, at = Date.now()) {
  const f = feedOf(id);
  f.activity = Math.max(f.activity, at);
  const q = getState().quiet[id];
  if (q !== undefined && at > q) markQuiet(id, false);
}

/** Label a working thread quiet, or not. Only a label: its status stays. */
function markQuiet(id: string, on: boolean, at = Date.now()) {
  const was = getState().quiet[id] !== undefined;
  if (was === on) return;
  setState((s) => {
    const quiet = { ...s.quiet };
    if (on) quiet[id] = at;
    else delete quiet[id];
    return { quiet };
  });
}

function handle(id: string, events: ScanEvent[], answer: boolean, past: boolean) {
  // What was read live already knows better than the same story replayed
  // (replays come in several chunks: only a live report counts here).
  const f = feedOf(id);
  if (past && f.heard) return;
  for (const e of events) {
    if (e.type === "probe") {
      if (answer) void sendInput({ Agent: id }, PROBE_REPLY).catch(() => {});
    } else if (e.type === "report") {
      if (!past) f.heard = true;
      const at = reportTime(past, Date.now(), getState().agents[id]?.status_changed_at);
      noteReport(id, "osc", e.report, at, !past);
    } else {
      // A new prompt or a reset: what the terminal said before is over,
      // except that it finished or failed.
      const was = getState().live[id]?.osc;
      if (was && was.state !== "done" && was.state !== "error") setLive(id, "osc", null);
    }
  }
}

/** Read `bytes` starting at output position `start`: only what's past what
 *  was read already; after a gap, the scanner starts over. */
function feed(id: string, start: number, bytes: Uint8Array, answer: boolean, past = false) {
  const f = feedOf(id);
  const stop = start + bytes.length;
  if (stop <= f.end) return;
  if (start > f.end) f.scan = createScanner();
  const fresh = start < f.end ? bytes.subarray(f.end - start) : bytes;
  f.end = stop;
  // Scrollback played back when you open a thread isn't the thread doing
  // something: a quiet one stays quiet.
  if (fresh.length && !past) touch(id);
  handle(id, f.scan(latin1(fresh)), answer, past);
}

function onChunk(chunk: PtyChunk, bytes: Uint8Array) {
  if (!("Agent" in chunk.session)) return;
  // Replayed scrollback is the past: its probe was answered (or not) then.
  if (chunk.replay) {
    const f = feedOf(chunk.session.Agent);
    f.scan = createScanner();
    f.end = chunk.seq;
  }
  feed(chunk.session.Agent, chunk.seq, bytes, !chunk.replay, chunk.replay);
}

/** Show `status` over the daemon's while the daemon's stays as it is now. */
function override(a: Agent, status: Agent["status"], reason: StatusOverride["reason"], notifyChange: boolean) {
  const o: StatusOverride = { from: a.status, since: a.status_changed_at, status, reason, at: Date.now() };
  setState((s) => ({
    overrides: { ...s.overrides, [a.id]: o },
    agents: s.agents[a.id] ? { ...s.agents, [a.id]: { ...s.agents[a.id], status } } : s.agents,
  }));
  if (notifyChange) statusChanged({ ...a, status }, a.status);
}

function release(id: string) {
  const o = getState().overrides[id];
  if (!o) return;
  setState((s) => {
    const overrides = { ...s.overrides };
    delete overrides[id];
    const a = s.agents[id];
    const back = a && a.status_changed_at === o.since ? { ...s.agents, [id]: { ...a, status: o.from } } : s.agents;
    return { overrides, agents: back };
  });
}

/** An Escape or Ctrl-C sent to a working thread: once it has had a moment,
 *  if the screen says the turn was interrupted, it stops showing as working
 *  (Claude Code fires no Stop hook for it). */
function onInput(session: { Agent: string } | { Terminal: string }, data: string) {
  if (!("Agent" in session)) return;
  // A prompt sent (or a choice made) starts something new: whatever was
  // shown over the daemon's status no longer holds, even before nebula
  // reports the new turn.
  if (data.includes("\r")) {
    const id = session.Agent;
    release(id);
    touch(id);
    // What it reported before you answered is answered: the CLI reports again.
    if (getState().live[id])
      setState((s) => {
        const live = { ...s.live };
        delete live[id];
        return { live };
      });
    return;
  }
  if (!isInterruptKey(data)) return;
  const a = getState().agents[session.Agent];
  if (!a || a.status !== "running") return;
  const since = a.status_changed_at;
  setTimeout(() => {
    void (async () => {
      const now = getState().agents[a.id];
      if (!now || now.status !== "running" || now.status_changed_at !== since) return;
      const lines = await readScreen(now, 16_000);
      const after = getState().agents[a.id];
      if (!lines || !after || after.status !== "running" || after.status_changed_at !== since) return;
      if (screenSaysInterrupted(lines)) override(after, "finished", "interrupted", false);
    })();
  }, INTERRUPT_SETTLE_MS);
}

/** Read the output tail of threads the app isn't attached to. */
async function pollTails() {
  const s = getState();
  const open = Object.values(s.agents).filter(
    (a) => a.alive && !a.archived && (a.status === "running" || a.status === "needs_feedback" || s.overrides[a.id]),
  );
  for (const id of feeds.keys()) if (!s.agents[id]) feeds.delete(id);
  for (const a of open) {
    if (isAttached({ Agent: a.id })) continue;
    const f = feedOf(a.id);
    // The first tail read (at launch, or a thread first seen) is what it
    // printed before: the past, like replayed scrollback.
    const first = f.end < 0;
    const tail = await tailOutput({ Agent: a.id }, TAIL_BYTES, first ? null : f.end);
    if (!tail || !tail.data.length) continue;
    feed(a.id, tail.end_seq - tail.data.length, tail.data, false, first);
  }
}

let mountedAt = 0;

/** Settle each thread's shown status against its reports and activity. */
export function settle(now = Date.now()) {
  const s = getState();
  for (const id of Object.keys(s.quiet)) if (!s.agents[id]) markQuiet(id, false);
  for (const a of Object.values(s.agents)) markQuiet(a.id, settleOne(a, now), now);
}

/** Settle one thread's override; whether it reads as quiet. */
function settleOne(a: Agent, now: number): boolean {
  const s = getState();
  // Held at a usage limit or a stall (limits.ts, stallWatch.ts): those
  // know better, and two holds would fight.
  if (a.archived || s.limits[a.id] || s.stalls[a.id] || s.asks[a.id]) return false;
  const o = s.overrides[a.id];
  // The status the daemon has, under any override.
  const daemon = o ? { ...a, status: o.from } : a;
  const live = pickLive(s.live[a.id]?.hook, s.live[a.id]?.osc);
  const view = shown(daemon, live, now);
  if (view.takeover) {
    if (!o || o.status !== view.status) override(daemon, view.status, view.reason, true);
    return false;
  }
  if (o && o.reason !== "interrupted") release(a.id);
  if (o) return false;
  // Since the app started counts as activity: it hasn't read the thread's
  // output yet, so it can't call it quiet. Quiet is a label on a thread
  // that's still working: it doesn't count as finished anywhere.
  const activity = Math.max(daemon.status_changed_at, feeds.get(a.id)?.activity ?? 0, live?.at ?? 0, mountedAt);
  return isQuiet(daemon.status, activity, now);
}

/** Mount once. */
export function useProgramStatusWatch() {
  useEffect(() => {
    if (isPreview()) return;
    mountedAt = Date.now();
    const offPty = onAnyPty(onChunk);
    const offInput = onAnyInput(onInput);
    let polling = false;
    let lastTick = Date.now();
    const t = setInterval(() => {
      // After a long gap (the Mac slept) nothing was read meanwhile, as at
      // launch: threads aren't called quiet on what was known before it.
      const now = Date.now();
      if (now - lastTick > WAKE_GAP_MS) mountedAt = now;
      lastTick = now;
      settle();
      if (polling) return;
      polling = true;
      void pollTails().finally(() => {
        polling = false;
      });
    }, POLL_MS);
    return () => {
      offPty();
      offInput();
      clearInterval(t);
    };
  }, []);
}
