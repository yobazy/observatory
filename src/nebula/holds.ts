// The statuses the app shows over an agent row from the daemon until the
// daemon has news of its own: a prompt you answered (working), a wait on
// you its screen hasn't shown yet (working, waitCheck.ts), a usage
// limit (waiting on you), a stalled turn (finished), and a status a CLI's
// own report took over with (programStatusWatch.ts); and a Codex thread's
// session id found from its log (codexSession.ts). client.ts runs every
// row it gets through held().
import { getState, setState } from "./store.ts";
import { withSessionStatus } from "./sessionStatus.ts";
import { withFoundSession } from "./codexSession.ts";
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

/** The waits still to be shown: agent id and since when. */
export function unseenWaits(): { id: string; since: number }[] {
  return [...waits].filter(([, w]) => !w.seen).map(([id, w]) => ({ id, since: w.since }));
}

/** The wait on you nebula reported for `id` at `since` is real: show it. */
export function waitSeen(id: string, since: number) {
  const w = waits.get(id);
  if (w?.since === since) w.seen = true;
}

/** You answered the prompt `a` is waiting on: it shows as working until
 *  the daemon has status news of its own. */
export function promptAnswered(a: Agent) {
  if (a.status !== "needs_feedback") return;
  answered.set(a.id, a.status_changed_at);
  setState((s) => {
    // What its CLI said while it waited (a permission prompt, a question)
    // is answered too: kept, it would take over again as "Needs you", with
    // a notification. The CLI reports afresh if it asks again.
    const live = { ...s.live };
    delete live[a.id];
    const overrides = { ...s.overrides };
    delete overrides[a.id];
    const agent = s.agents[a.id];
    return { live, overrides, agents: agent ? { ...s.agents, [a.id]: { ...agent, status: "running" } } : s.agents };
  });
}

/** An agent row from the daemon, kept waiting on you while limits.ts holds
 *  it at a usage limit, finished while stallWatch.ts holds it stopped at
 *  its prompt, or working once you've answered its prompt or while its
 *  wait on you hasn't shown on its screen: until
 *  the daemon has status news of its own. */
export function held(a: Agent): Agent {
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
  a = withSessionStatus(a);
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
