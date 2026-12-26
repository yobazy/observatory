// The statuses the app shows over an agent row from the daemon until the
// daemon has news of its own: a prompt you answered (working), a wait on
// you its screen hasn't shown yet (working, waitCheck.ts), a usage
// limit (waiting on you), a stalled turn (finished), subagents still out
// (working, agentsOut.ts), and a status a CLI's
// own report took over with (programStatusWatch.ts); and a Codex thread's
// session id found from its log (codexSession.ts). client.ts runs every
// row it gets through held(). A thread's own window shows what the main one
// does instead (mainShows.ts): nothing there watches for these.
import { withAgentsOut } from "./agentsOut.ts";
import { getState, setState } from "./store.ts";
import { withSessionStatus } from "./sessionStatus.ts";
import { withFoundSession } from "./codexSession.ts";
import type { ShownThread } from "./mainShows.ts";
import type { Agent } from "./types";

// Prompts answered from this app, by agent: since when it was waiting.
// nebula only hears a permission prompt was answered once the command it
// allowed ends or the next one starts, so a long command would leave the
// agent "waiting on you" all the while it runs.
const answered = new Map<string, number>();

// Claude threads nebula says wait on you, by agent: since when, and whether
// their screen or hooks have shown the wait yet (waitWatch.ts). Until they
// have, the thread shows as working: nothing is flagged, notified or told
// to its lead.
const waits = new Map<string, { since: number; seen: boolean }>();

// Threads whose news went to another agent (given.ts), and those of them
// whose unread mark is hidden for it: since when.
let hush: ReadonlyMap<string, unknown> = new Map();
const hushed = new Map<string, number>();

function hushedAs(a: Agent): Agent {
  if (!hush.has(a.id) || !a.unseen) {
    hushed.delete(a.id);
    return a;
  }
  hushed.set(a.id, a.status_changed_at);
  return { ...a, unseen: false };
}

/** Show these threads as read, and those no longer among them as they are. */
export function hushUnseen(given: ReadonlyMap<string, unknown>) {
  hush = given;
  const { agents } = getState();
  const next = { ...agents };
  let moved = false;
  for (const a of Object.values(agents)) {
    const at = hushed.get(a.id);
    let shown = a;
    if (given.has(a.id)) shown = a.unseen ? hushedAs(a) : a;
    else if (at !== undefined) {
      hushed.delete(a.id);
      if (at === a.status_changed_at && a.status === "finished") shown = { ...a, unseen: true };
    }
    if (shown !== a) [next[a.id], moved] = [shown, true];
  }
  if (moved) setState({ agents: next });
}

// The main window's statuses, in a thread's window; null in the main one.
let told: Map<string, ShownThread> | null = null;
let onAnswered: (a: Agent) => void = () => {};

/** This is a thread's window: show threads as the main window says it does,
 *  and tell it (`answered`) of a prompt answered here. */
export function followMain(answered: (a: Agent) => void) {
  told ??= new Map();
  onAnswered = answered;
}

/** The main window's statuses: the threads whose shown one changed here, and
 *  what each was. */
export function heardStatuses(threads: Record<string, ShownThread>): { agent: Agent; from: Agent["status"] }[] {
  told = new Map(Object.entries(threads));
  // It has heard the answer, so what it says from now on is news.
  for (const [id, t] of told) if (t.status !== "needs_feedback") answered.delete(id);
  const { agents } = getState();
  const changed: { agent: Agent; from: Agent["status"] }[] = [];
  const next = { ...agents };
  for (const a of Object.values(agents)) {
    const shown = asMainShows(a, told);
    if (shown.status === a.status && shown.session_id === a.session_id) continue;
    next[a.id] = shown;
    if (shown.status !== a.status) changed.push({ agent: shown, from: a.status });
  }
  setState({ agents: next });
  return changed;
}

function asMainShows(a: Agent, told: Map<string, ShownThread>): Agent {
  const said = told.get(a.id);
  // What it said of an earlier status is old news, and a connection it lost
  // is its own.
  const t = said?.since === a.status_changed_at && said.status !== "disconnected" ? said : null;
  let { status, session_id } = a;
  if (t) ({ status, session: session_id } = t);
  else {
    // A wait it hasn't said is real yet shows as working, as it does there.
    if (a.kind === "claude" && status === "needs_feedback") status = "running";
    if (a.kind === "codex") session_id = withFoundSession(a).session_id ?? said?.session ?? null;
  }
  const since = answered.get(a.id);
  if (since !== undefined) {
    if (since !== a.status_changed_at) answered.delete(a.id);
    else if (status === "needs_feedback") status = "running";
  }
  return withSessionStatus({ ...a, status, session_id });
}

/** The waits still to be shown: agent id and since when. */
export function unseenWaits(): { id: string; since: number }[] {
  return [...waits].filter(([, w]) => !w.seen).map(([id, w]) => ({ id, since: w.since }));
}

/** The wait on you nebula reported for `id` at `since` is real: show it. */
export function waitSeen(id: string, since: number) {
  const w = waits.get(id);
  if (w?.since === since) w.seen = true;
}

/** Whether nebula itself has `a` waiting on you as it stands, and it was seen. */
export function seenWait(a: Agent): boolean {
  const w = waits.get(a.id);
  return w?.since === a.status_changed_at && w.seen;
}

/** You answered the prompt `a` is waiting on: it shows as working until
 *  the daemon has status news of its own. */
export function promptAnswered(a: Agent) {
  if (a.status !== "needs_feedback") return;
  answered.set(a.id, a.status_changed_at);
  onAnswered(a);
  setState((s) => {
    // What its CLI said while it waited (a permission prompt, a question)
    // is answered too: kept, it would take over again as "Needs you", with
    // a notification. The CLI reports afresh if it asks again.
    const live = { ...s.live };
    delete live[a.id];
    const overrides = { ...s.overrides };
    delete overrides[a.id];
    const asks = { ...s.asks };
    // One nebula has finished: no news would come to end a "working".
    const status = asks[a.id] ?? "running";
    delete asks[a.id];
    const agent = s.agents[a.id];
    return { live, overrides, asks, agents: agent ? { ...s.agents, [a.id]: { ...agent, status } } : s.agents };
  });
}

/** An agent row from the daemon, kept waiting on you while limits.ts holds
 *  it at a usage limit or askHold.ts has its question on screen, finished
 *  while stallWatch.ts holds it stopped at its prompt, or working once
 *  you've answered its prompt or while its wait on you hasn't shown on its
 *  screen: until the daemon has status news of its own. */
export function held(a: Agent): Agent {
  a = hushedAs(a);
  if (told) return asMainShows(a, told);
  // A status shown over these (programStatusWatch.ts) was set against the
  // status they give, so it's compared with that.
  return overridden(holds(withFoundSession(a)));
}

function overridden(a: Agent): Agent {
  const o = getState().overrides[a.id];
  if (!o) return a;
  if (a.status === o.from && a.status_changed_at === o.since) return { ...a, status: o.status };
  setState((s) => {
    const overrides = { ...s.overrides };
    delete overrides[a.id];
    return { overrides };
  });
  return a;
}

function holds(a: Agent): Agent {
  a = withAgentsOut(withSessionStatus(a));
  const since = answered.get(a.id);
  if (since !== undefined) {
    if (a.status === "needs_feedback" && a.status_changed_at === since) a = { ...a, status: "running" };
    else answered.delete(a.id);
  }
  if (a.kind === "claude" && a.status === "needs_feedback") {
    let w = waits.get(a.id);
    if (w?.since !== a.status_changed_at) waits.set(a.id, (w = { since: a.status_changed_at, seen: false }));
    if (!w.seen) a = { ...a, status: "running" };
  } else waits.delete(a.id);
  const ask = getState().asks[a.id];
  if (ask) {
    // Finished while it asked is a turn over; asking though nebula already had
    // it finished, more of the same says nothing.
    const has = a.status === "finished" && ask === "finished" ? "finished" : a.status === "running" || a.status === "needs_feedback" ? "running" : null;
    if (a.alive && has) {
      if (has !== ask) setState((s) => ({ asks: { ...s.asks, [a.id]: has } }));
      return { ...a, status: "needs_feedback" };
    }
    setState((s) => {
      const asks = { ...s.asks };
      delete asks[a.id];
      return { asks };
    });
  }
  const stall = getState().stalls[a.id];
  if (stall) {
    if (a.status === "running" && a.status_changed_at === stall.since) return { ...a, status: "finished" };
    setState((s) => {
      const stalls = { ...s.stalls };
      delete stalls[a.id];
      return { stalls };
    });
  }
  const hit = getState().limits[a.id];
  if (!hit) return a;
  if (a.status === "running" && a.status_changed_at === hit.since) return { ...a, status: "needs_feedback" };
  setState((s) => {
    const limits = { ...s.limits };
    delete limits[a.id];
    return { limits };
  });
  return a;
}
