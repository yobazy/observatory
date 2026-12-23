// Codex threads nebula never got a session id for, with the one their log
// gave (codexSessionWatch.ts). Since Codex 0.178 its hooks run without
// nebula's environment, so nebula doesn't hear the id (nebula#221), and
// without one the Read view has nothing to open. Nor with another agent's:
// a `claude -p` the thread runs as a command reports to nebula as the thread,
// and nebula takes its id. Kept free of the app so its tests can load it.
import type { Agent } from "./types";

/** Found ids, by agent. */
const found = new Map<string, string>();

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** When a ULID (nebula's ids) was made, in ms; null if it isn't one. */
export function ulidMs(id: string): number | null {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id)) return null;
  let ms = 0;
  for (const c of id.slice(0, 10).toUpperCase()) ms = ms * 32 + CROCKFORD.indexOf(c);
  return ms;
}

/** Whether an id nebula gave a Codex thread is Claude Code's: those are
 *  random UUIDs (version 4), and Codex's are made from the time (version 7). */
const isClaudes = (session: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session);

/** A Codex thread without a session id still to be looked for. */
export function needsSession(a: Agent): boolean {
  return a.kind === "codex" && !a.session_id && !a.archived && !found.has(a.id);
}

/** A running Codex thread whose id came from its log: opened again after a
 *  sleep it's a new Codex, with a new log, so the look is taken again. */
export function mayHaveMoved(a: Agent): boolean {
  return a.alive && !a.archived && a.kind === "codex" && !!a.session_id && found.get(a.id) === a.session_id;
}

/** Its log was found: the thread reads as having this session. */
export function sessionFound(agentId: string, session: string) {
  found.set(agentId, session);
}

/** An agent row from the daemon, with the session id its log gave when the
 *  daemon has none, or Claude Code's. One of Codex's the daemon gives wins. */
export function withFoundSession(a: Agent): Agent {
  if (a.kind !== "codex" || (a.session_id && !isClaudes(a.session_id))) return a;
  return { ...a, session_id: found.get(a.id) ?? null };
}
