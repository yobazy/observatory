// Keeps a Claude thread awake while its subagents are out (agentsOut.ts), or
// while it asks you something though nebula has it finished (askHold.ts), and
// tells its lead when its session closed on them all the same. nebula spares
// a session some client has attached, so that's what this does, on this
// machine's own threads; the thread itself hears of a lost subagent from its
// CLI when it's started again.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { agentsOut, backToFinished, keepsNow, noteOut, outIn, withAgentsOut, type Out } from "./agentsOut.ts";
import { worktreeName } from "./branches";
import { allCards } from "./cards";
import { isAttached, isPreview, onAgentStatus, send, statusChanged } from "./client";
import { LINE_PREFIX, leadIds } from "./lead";
import { isMine } from "./leadBook";
import { tellNews } from "./leadTell";
import { sizeFor } from "./screen";
import { getState, listedProject, setState } from "./store";
import type { Transcript } from "./transcript";
import type { Agent } from "./types";

const POLL_MS = 10_000;
/** How often a thread's log is read; at once when its status has moved. */
const READ_MS = 30_000;
/** One that's finished with nothing out is only looked at now and then. */
const AGAIN_MS = 5 * 60_000;
/** How long one looks closed before it's said to be: a daemon coming back
 *  hasn't listed its threads for a moment. */
const CLOSED_MS = 15_000;
/** How long a lead that can't be told yet is tried. */
const TELL_MS = 10 * 60_000;

const KEY = "observatory.agentsOut";
const readAt = new Map<string, { at: number; since: number }>();
const reading = new Set<string>();
/** The threads this copy has attached. */
const kept = new Set<string>();
/** The connection they're attached on. */
let epoch = 0;
/** Closed with subagents out, and not told of yet. */
const cut = new Map<string, Out & { seen: number }>();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(agentsOut()));
  } catch {
    // Without storage they're read again.
  }
}

/** Those out when the run before this one stopped. */
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Out>;
    for (const [id, out] of Object.entries(raw)) if (out?.n && out.ended) noteOut(id, out);
  } catch {
    // As above.
  }
}

const logOf = (a: Agent) =>
  invoke<Transcript | null>("thread_transcript", { session: a.session_id, from: Number.MAX_SAFE_INTEGER, kind: a.kind }).catch(() => null);

function show(a: Agent, next: Agent) {
  if (next.status === a.status) return;
  setState((s) => ({ agents: { ...s.agents, [a.id]: next } }));
  statusChanged(next, a.status);
}

function keep(id: string, on: boolean) {
  const session = { Agent: id };
  // Open in a pane, it's spared already: attaching again would draw it anew.
  if (on === kept.has(id) || (on && isAttached(session))) return;
  if (on) kept.add(id);
  else kept.delete(id);
  void send(on ? "Attach" : "Detach", on ? { session, from_seq: null, ...sizeFor(id) } : { session }).catch(() => {
    // One that failed still counts as a holder (client.ts) until it lets go.
    if (on && kept.delete(id)) void send("Detach", { session }).catch(() => {});
  });
}

/** Whether `id` would be put to sleep in the middle of something. */
const busyStill = (id: string) => getState().asks[id] === "finished" || keepsNow(id, agentsOut()[id] ?? null);

async function look(id: string) {
  const a = getState().agents[id];
  if (!a?.session_id) return;
  const log = await logOf(a);
  const now = getState().agents[id];
  if (!now?.alive || now.session_id !== a.session_id) return;
  const was = agentsOut()[id];
  // Out of reach, or an older server: what was known stands, for as long as
  // any is waited for.
  if (!log && !was) return;
  // A command of yours at its prompt (/model) reads as a turn: those out stay
  // out until a turn ends without them.
  const out = outIn(log) ?? (was && (!log || (log.agentsOut && !log.turnEndedAt)) ? outIn({ agentsOut: log?.agentsOut ?? was.n, turnEndedAt: was.ended }) : null);
  if (out?.n !== was?.n || out?.ended !== was?.ended) {
    noteOut(id, out);
    save();
  }
  if (!out) show(now, backToFinished(now) ?? now);
  else if (now.status === "finished") show(now, withAgentsOut(now));
  // Another machine's are its own server's to keep.
  if (!getState().machineOf[id]) keep(id, busyStill(id));
}

/** Its session closed with subagents out: tell its project's lead, once. */
async function tellCut(id: string, out: Out & { seen: number }) {
  const s = getState();
  const a = s.agents[id];
  const wt = a && s.worktrees[a.worktree_id];
  if (!a || a.archived || !wt || Date.now() - out.seen > TELL_MS) return void cut.delete(id);
  // Only looked closed, or it's up again, and hears it from its CLI.
  if (a.alive) return void cut.delete(id);
  if (Date.now() - out.seen < CLOSED_MS) return;
  const cards = allCards();
  const lead = (cards[wt.project_id] ?? cards[listedProject(s, wt.project_id) ?? ""])?.lead?.agentId;
  if (!lead || leadIds(cards, s.prefs.topLead).has(id)) return void cut.delete(id);
  if (!isMine(lead)) return;
  cut.delete(id);
  // As it stands: they may have come in since the last look.
  const log = await logOf(a);
  if (!log) return void cut.set(id, out);
  if (!log.agentsOut) return;
  const who = out.n === 1 ? "a subagent" : `${out.n} subagents`;
  const line = `${LINE_PREFIX}cut off: ${a.name} on ${worktreeName(wt)} (agent ${id}): its session closed while ${who} it sent off ${out.n === 1 ? "was" : "were"} still out, so that work stopped. NUDGE it to pick it up`;
  if (!(await tellNews(lead, `cut|${id}|${out.ended}`, [line]).catch(() => false))) cut.set(id, out);
}

function tick() {
  const s = getState();
  if (!s.loaded || s.link.state !== "connected") return;
  // A new connection has nothing attached.
  if (s.epoch !== epoch) {
    epoch = s.epoch;
    for (const id of [...kept]) keep(id, false);
    readAt.clear();
  }
  const now = Date.now();
  for (const [id, out] of Object.entries(agentsOut())) {
    const a = s.agents[id];
    if (a?.alive && !a.archived) continue;
    // On another machine that's out of reach: only not here.
    if (!a && s.machineOf[id]) continue;
    noteOut(id, null);
    save();
    keep(id, false);
    if (a && !a.archived) cut.set(id, { ...out, seen: now });
  }
  for (const [id, out] of cut) void tellCut(id, out);
  for (const id of new Set([...kept, ...Object.keys(s.asks)])) if (!s.machineOf[id]) keep(id, !!s.agents[id]?.alive && busyStill(id));
  for (const a of Object.values(s.agents)) {
    if (a.kind !== "claude" || !a.alive || a.archived || !a.session_id || reading.has(a.id)) continue;
    const last = readAt.get(a.id);
    if (last && last.since === a.status_changed_at && now - last.at < (a.status === "finished" ? AGAIN_MS : READ_MS)) continue;
    readAt.set(a.id, { at: now, since: a.status_changed_at });
    reading.add(a.id);
    void look(a.id).finally(() => reading.delete(a.id));
  }
}
/** Mount once, in the main window and in a serve's rules. */
export function useAgentsOutWatch() {
  useEffect(() => {
    if (isPreview()) return;
    load();
    // Its session closed: let go at once, or a message sent now would take it
    // for one that's up.
    const off = onAgentStatus((a) => {
      if (!a.alive) keep(a.id, false);
    });
    const t = setInterval(tick, POLL_MS);
    return () => {
      off();
      clearInterval(t);
    };
  }, []);
}
