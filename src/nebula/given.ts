// Whose news each thread's is, in the app (toParent.ts, S194): what the
// Inbox, Decisions, the counts, unread dots, banners and flags leave out
// because it went to the thread that started it. The main window works it
// out, mounted once by App; what's given shows as read everywhere (holds.ts),
// and a banner about it waits until it's yours after all.
import { useEffect } from "react";
import { invokeOn } from "./hubs";
import { hushUnseen } from "./holds";
import { asksNow } from "./decisions";
import { lineageRecord, startedForYou } from "./lineage";
import { getState, subscribe, type State } from "./store";
import { givenToParents, joined, NOTHING_GIVEN, OriginsToAsk, readOrigins, TurnsBegan, type Given, type Origins } from "./toParent";
import type { Agent, AgentStatus } from "./types";

type GivenState = Pick<State, "agents" | "worktrees" | "prefs" | "stalls">;

/** What each machine says of who started its threads ("" for this one). */
const from = new Map<string, Origins>();
let origins: Origins = {};
const turns = new TurnsBegan();
/** Counts what's been learned that isn't in the app's state: a reply read,
 *  what a machine said, or a failure's time to be picked up over. */
let learned = 0;

let last: { key: unknown[]; given: Given; next: number | null } | null = null;
function work(s: GivenState) {
  const { entries } = lineageRecord();
  const key = [s.agents, s.worktrees, s.prefs.followUps, s.prefs.autoFollowUps, s.stalls, entries, learned];
  if (last && key.every((k, i) => k === last!.key[i])) return last;
  const got = givenToParents(Object.values(s.agents), {
    worktrees: s.worktrees,
    origins,
    record: (id) => {
      const e = entries[id];
      // Flagging one yourself makes it yours too.
      const flagged = s.prefs.followUps?.[id] !== undefined && !s.prefs.autoFollowUps?.[id];
      return { by: e && e.startedBy !== "you" && e.startedBy !== "automation" ? (e.by ?? e.parent) : null, yours: startedForYou(e) || flagged };
    },
    asks: (id) => asksNow(s.agents[id]) === true,
    stalled: (id) => !!s.stalls[id],
    began: (id) => turns.read.get(id),
    now: Date.now(),
  });
  return (last = { key, ...got });
}

/** The threads whose news went to another agent. */
export const givenNow = (s: GivenState): Given => (on ? work(s).given : NOTHING_GIVEN);

/** Whether a thread finished, or failed, for another agent: it's no news to
 *  you. Waiting on a prompt, it's always yours. */
export const answersAgent = (s: GivenState, a: Agent): boolean => givenNow(s).has(a.id);

let on = false;
let look: () => void = () => {};
/** Something it goes by was learned: a thread's reply was read. */
export function learnedMore() {
  learned++;
  look();
}

// ---- banners that wait ----

type Tell = (agent: Agent, from: AgentStatus) => void;
const waiting = new Map<string, { at: number; from: AgentStatus; tell: Tell }>();
/** Tell of this change once it's yours after all: a failure nobody picked up,
 *  or a reply that turns out to ask you something. */
export const tellIfYours = (a: Agent, from: AgentStatus, tell: Tell) => void waiting.set(a.id, { at: a.status_changed_at, from, tell });

function tellYours(s: State, given: Given) {
  for (const [id, w] of [...waiting]) {
    const a = s.agents[id];
    if (a?.status_changed_at === w.at && !a.archived && given.has(id)) continue;
    waiting.delete(id);
    if (a?.status_changed_at === w.at && !a.archived) w.tell(a, w.from);
  }
}

// ---- keeping it up to date ----

const ASK_MS = 500;
const RETRY_MS = 60_000;
const toAsk = new Map<string, OriginsToAsk>();
const later = new Map<string, number>();

/** Ask each machine whose threads are in about those that moved. */
function askOrigins(s: State) {
  const machines = [...(s.loaded ? [""] : []), ...Object.keys(s.hubs).filter((h) => s.hubs[h].loaded)];
  for (const m of machines) {
    if ((later.get(m) ?? 0) > Date.now()) continue;
    const ask = toAsk.get(m) ?? new OriginsToAsk();
    toAsk.set(m, ask);
    const due = ask.due(Object.values(s.agents).filter((a) => (s.machineOf[a.id] ?? "") === m));
    if (!due.length) continue;
    void invokeOn<unknown>(m || null, "thread_origins", { threads: due }).then(
      (raw) => {
        const got = { ...from.get(m), ...readOrigins(raw) };
        if (JSON.stringify(got) === JSON.stringify(from.get(m))) return;
        from.set(m, got);
        origins = joined([...from.values()]);
        learnedMore();
      },
      () => {
        // An older server doesn't say, and one that dropped off may later.
        ask.again();
        later.set(m, Date.now() + RETRY_MS);
      },
    );
  }
}

/** Keep it up to date, until the answer is called. */
export function startGiven(): () => void {
  on = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let asking: ReturnType<typeof setTimeout> | null = null;
  let seen: unknown[] = [];
  let busy = false;
  const run = () => {
    // Hiding an unread mark changes the threads, which comes back here.
    if (busy) return;
    busy = true;
    try {
      const s = getState();
      turns.look(Object.values(s.agents), last?.given ?? NOTHING_GIVEN);
      const { given, next } = work(s);
      hushUnseen(given);
      turns.look(Object.values(getState().agents), given);
      tellYours(getState(), given);
      if (timer) clearTimeout(timer);
      timer = next === null ? null : setTimeout(learnedMore, Math.max(1_000, next - Date.now()));
    } finally {
      busy = false;
    }
  };
  look = run;
  const changed = () => {
    const s = getState();
    const now = [s.agents, s.worktrees, s.hubs, s.stalls, s.prefs.followUps, s.prefs.autoFollowUps];
    if (busy || now.every((x, i) => x === seen[i])) return;
    seen = now;
    run();
    asking ??= setTimeout(() => {
      asking = null;
      askOrigins(getState());
    }, ASK_MS);
  };
  const off = subscribe(changed);
  changed();
  return () => {
    off();
    on = false;
    look = () => {};
    if (timer) clearTimeout(timer);
    if (asking) clearTimeout(asking);
  };
}

/** Mount once, in App. */
export function useGiven() {
  useEffect(startGiven, []);
}
