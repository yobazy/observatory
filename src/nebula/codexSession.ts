// Codex threads nebula never got a session id for, with the one their log
// gave (codexSessionWatch.ts). Since Codex 0.178 its hooks run without
// nebula's environment, so nebula doesn't hear the id (nebula#221), and
// without one the Read view has nothing to open. Kept free of the app so
// its tests can load it.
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
 *  daemon has none. One the daemon gives wins. */
export function withFoundSession(a: Agent): Agent {
  if (a.session_id || a.kind !== "codex") return a;
  const s = found.get(a.id);
  return s ? { ...a, session_id: s } : a;
}
