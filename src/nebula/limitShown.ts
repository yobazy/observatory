// The usage limit the app itself saw a thread stop at, for one whose log
// doesn't say: Codex's and Cursor's read off the screen (limits.ts), Claude's
// from its failed turn's hook, until the thread moves on. The limit bar, the
// thread's label and "Continue with…" all go by it.
import { rateLimitHits } from "./statusHooksRunner";
import type { State } from "./store";
import type { Agent } from "./types";

export function shownLimit(s: Pick<State, "limits">, a: Agent): { text: string; at: number } | null {
  if (a.archived) return null;
  const held = s.limits[a.id];
  if (held) return { text: held.message, at: held.seenAt ?? held.since };
  if (a.status === "running") return null;
  const hit = rateLimitHits().find((h) => h.agent === a.id && a.status_changed_at <= h.at);
  return hit ? { text: hit.text, at: hit.at } : null;
}

/** What it said, alone. */
export const limitOf = (s: Pick<State, "limits">, a: Agent): string | null => shownLimit(s, a)?.text ?? null;
