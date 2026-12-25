// Whether each thread can be closed, from the line its last reply ends with
// ("✅ Safe to close", "🟠 Keep open: …", "🔴 Don't close: …"). Read from the
// log's latest turn once per status change, and only for threads at rest. A
// read that finds no verdict is tried again a few times: a thread can come to
// rest a moment before its last reply lands in the log.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview, request } from "./client";
import { flash, getState, setState } from "./store";
import { attempt } from "./attempt";
import { afterClosing } from "./recentThreads";
import type { Chip } from "./replycard";
import { readVerdict } from "./verdictLine";
import type { Turn } from "./turnsummary";
import { noteTurnNumber } from "./turnCount";
import { sameSession, type Agent } from "./types";

const known = new Map<string, { key: string; verdict: Chip | null; last: number | null; tries: number }>();
const listeners = new Set<() => void>();
let version = 0;
// One log read at a time: a sidebar full of threads shouldn't read them all at once.
let line: Promise<unknown> = Promise.resolve();
const queued = new Set<string>();

const keyOf = (a: Agent) => `${a.session_id}:${a.status}:${a.status_changed_at}`;

/** How long after each read that found no verdict to read again (ms). */
const AGAIN_MS = [2_000, 5_000, 15_000];

/** Only a finished thread whose log the app reads can say it's done. */
const readable = (a: Agent) => !a.archived && a.status === "finished" && !!a.session_id && (a.kind === "claude" || a.kind === "codex");

function set(agent: Agent, verdict: Chip | null, last: number | null = null) {
  const was = known.get(agent.id);
  const tries = was?.key === keyOf(agent) ? was.tries + 1 : 1;
  known.set(agent.id, { key: keyOf(agent), verdict, last, tries });
  version++;
  listeners.forEach((l) => l());
  // The reply may not be in the log yet: look again, while the thread stays as it is.
  if (!verdict && tries <= AGAIN_MS.length)
    setTimeout(() => {
      const now = getState().agents[agent.id];
      if (now && keyOf(now) === keyOf(agent) && known.get(agent.id)?.tries === tries) check(now, true);
    }, AGAIN_MS[tries - 1]);
}

/** A turn already read elsewhere (the turn strip) counts too. */
export function noteTurn(agent: Agent, turn: Turn | null) {
  noteTurnNumber(agent.id, turn?.number);
  if (readable(agent) && turn) set(agent, readVerdict(turn.saidEnd ?? turn.said ?? ""), turn.last);
}

/** The thread's verdict, if it's at rest and its last reply gave one. */
export function verdictOf(agent: Agent): Chip | null {
  const got = known.get(agent.id);
  return readable(agent) && got?.key === keyOf(agent) ? got.verdict : null;
}

/** The verdict and when its reply landed (Unix seconds), once read for the
 *  thread as it is now; undefined until then. */
export function readingOf(agent: Agent): { verdict: Chip | null; last: number | null } | undefined {
  const got = known.get(agent.id);
  return readable(agent) && got?.key === keyOf(agent) ? got : undefined;
}

/** Read the thread's latest turn if it hasn't been yet, in line with the
 *  rest; resolves once it's been read (or found unreadable). */
export function readTurn(agent: Agent): Promise<unknown> {
  check(agent);
  return line;
}

/** Like verdictOf, but undefined while a thread at rest hasn't been read
 *  yet (S28's `safe to close` waits for it), and null for one not at rest. */
export function verdictKnown(agent: Agent): Chip | null | undefined {
  if (!readable(agent)) return null;
  const got = known.get(agent.id);
  return got?.key === keyOf(agent) ? got.verdict : undefined;
}

/** The turn a thread said ✅ Safe to close in, as a mark; null when it's
 *  not at rest saying so, undefined while its reply is unread. */
export function safeMark(a: Agent): string | null | undefined {
  const v = verdictKnown(a);
  if (v === undefined) return undefined;
  return v?.tone === "done" ? `${a.status_changed_at}` : null;
}

/** Read a thread's verdict when it comes to rest, without a view showing
 *  it (S28: a lead hears when a thread says ✅ Safe to close). */
export const checkVerdict = (agent: Agent) => check(agent);

/** Wait for a verdict read; listeners hear each one. */
export function onVerdicts(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Read once per status change; `again` reads a thread already read. */
function check(agent: Agent, again = false) {
  if (!readable(agent) || (!again && known.get(agent.id)?.key === keyOf(agent)) || queued.has(agent.id)) return;
  queued.add(agent.id);
  line = line.then(async () => {
    const now = getState().agents[agent.id] ?? agent;
    try {
      if (!readable(now) || (!again && known.get(now.id)?.key === keyOf(now))) return;
      const turn = await latestTurn(now);
      noteTurnNumber(now.id, turn?.number);
      set(now, turn ? readVerdict(turn.saidEnd ?? turn.said ?? "") : null, turn?.last ?? null);
    } catch {
      set(now, null);
    } finally {
      queued.delete(agent.id);
    }
  });
}

const latestTurn = async (a: Agent): Promise<Turn | null> =>
  isPreview()
    ? (await import("./mock")).mockTurn(getState(), a.id)
    : a.session_id && (a.kind === "claude" || a.kind === "codex")
      ? await invoke<Turn | null>("thread_turn", { session: a.session_id, kind: a.kind })
      : null;

/** The thread's latest turn read now, past the cache and the line (S28: a
 *  lead's ARCHIVE goes by the reply as it is when it asks). What it reads
 *  is kept, so the sidebar and the lead's events catch up too. Throws when
 *  the log can't be read. */
export async function readTurnNow(agent: Agent): Promise<Turn | null> {
  const turn = await latestTurn(agent);
  if (readable(agent)) {
    noteTurnNumber(agent.id, turn?.number);
    set(agent, turn ? readVerdict(turn.saidEnd ?? turn.said ?? "") : null, turn?.last ?? null);
  }
  return turn;
}

function useVersion() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
}

/** The thread's verdict, read when it comes to rest. */
export function useVerdict(agent: Agent | undefined): Chip | null {
  useVersion();
  const key = agent ? keyOf(agent) : "";
  useEffect(() => {
    if (agent) check(agent);
  }, [agent?.id, key]);
  return agent ? verdictOf(agent) : null;
}

/** Close a thread its reply said was done: archive it, move on from it, and
 *  offer Undo instead of asking first. Settles once the daemon has it. */
export function closeThread(agent: Agent): Promise<unknown> {
  const archived = request("ArchiveAgent", { id: agent.id });
  if (sameSession(getState().selectedSession, { Agent: agent.id })) setState(afterClosing);
  flash(`Closed ${agent.name}`, 6000, { label: "Undo", run: () => void attempt(request("UnarchiveAgent", { id: agent.id })) });
  return archived;
}
