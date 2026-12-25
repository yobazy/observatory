// Which Claude threads have subagents out past their turn, by their own logs
// (the CLI counts them as a turn ends). nebula keeps such a thread running,
// but gives up once its subagents have said nothing for 30 minutes: one
// waiting on a permission prompt, or on a long command. It then has the
// thread as finished and puts it to sleep, and the subagent goes with it.
// Here such a thread stays running, as holds.ts shows it, and
// agentsOutWatch.ts keeps it awake. Kept free of the app so its tests run
// under Node.
import type { Agent } from "./types";

/** Attached this long after its turn: well before nebula's 30 minutes, and
 *  late enough that few threads ever are. Attaching sizes a terminal. */
export const KEEP_AFTER_MS = 20 * 60_000;
/** No subagent is waited for longer than this after its turn. */
export const KEEP_MOST_MS = 12 * 60 * 60_000;

export interface Out {
  /** How many. */
  n: number;
  /** When the turn that left them out ended, ms. */
  ended: number;
}

let known: Record<string, Out> = {};
/** nebula's own status_changed_at for a finished thread shown as running. */
const finishedAt = new Map<string, number>();

export const agentsOut = (): Readonly<Record<string, Out>> => known;

export function noteOut(id: string, out: Out | null) {
  const { [id]: _, ...rest } = known;
  known = out ? { ...rest, [id]: out } : rest;
}

/** What a read of its log says: the subagents out, while its turn is over. */
export function outIn(log: { agentsOut?: number; turnEndedAt?: number | null } | null, now = Date.now()): Out | null {
  if (!log?.agentsOut || !log.turnEndedAt || now - log.turnEndedAt >= KEEP_MOST_MS) return null;
  return { n: log.agentsOut, ended: log.turnEndedAt };
}

/** Whether to keep `a` attached now. One nebula has finished already can be
 *  put to sleep any second. */
export const keepsNow = (id: string, out: Out | null, now = Date.now()): boolean => !!out && (finishedAt.has(id) || now - out.ended >= KEEP_AFTER_MS);

/** When nebula last changed the status of `a`, as shown here. */
export const nebulaSince = (a: Agent): number => finishedAt.get(a.id) ?? a.status_changed_at;

/** `a`, as nebula has it, as shown: running while its subagents are out, though nebula has it
 *  finished. Since before its turn ended, as when nebula holds it itself:
 *  that's how a message is known to go straight in (heldAtPrompt). */
export function withAgentsOut(a: Agent): Agent {
  const out = known[a.id];
  if (a.kind !== "claude" || a.status !== "finished" || !a.alive || a.archived || !out) {
    finishedAt.delete(a.id);
    return a;
  }
  finishedAt.set(a.id, a.status_changed_at);
  return { ...a, status: "running", status_changed_at: Math.min(a.status_changed_at, out.ended - 1) };
}

/** `a` as nebula has it, once its subagents are in; null when it's shown so. */
export function backToFinished(a: Agent): Agent | null {
  const at = finishedAt.get(a.id);
  finishedAt.delete(a.id);
  return at === undefined || a.status === "finished" ? null : { ...a, status: "finished", status_changed_at: at };
}
