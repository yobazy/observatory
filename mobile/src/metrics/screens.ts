// The screen a route is, for the workflow metrics (S79): its pattern, never
// its ids, so `h/[host]/thread/[id]` is "thread" whichever thread it shows.
// Pure, so its tests run under Node.
import { token } from "@shared/nebula/metricsSchema";

/** The screen for expo-router's segments; `kind` is the terminal route's
 *  `?kind=terminal` (a shell, not a thread's terminal), `lead` whether the
 *  thread on it is a lead's (its chat). */
export function screenOf(segments: readonly string[], o: { kind?: string | null; lead?: boolean } = {}): string {
  const parts = segments.filter((s) => !s.startsWith("(") && !s.startsWith("["));
  const [first, second] = parts;
  if (!first || first === "index") return "home";
  if (first === "h") {
    if (second === "terminal") return o.kind === "terminal" ? "shell" : "terminal";
    if (second === "thread") return o.lead ? "chat" : "thread";
    return token(second) ?? "other";
  }
  if (first === "thread") return "link";
  if (first === "new") return "new_task";
  if (first === "add") return "add_project";
  return token(first) ?? "other";
}

/** A route that shows one thread (its reader or its terminal): the thread
 *  key `hostId/id`, and which. */
export function threadOn(screen: string, params: { host?: unknown; id?: unknown }): { key: string; hostId: string; id: string; on: "reader" | "terminal" } | null {
  const hostId = typeof params.host === "string" ? params.host : null;
  const id = typeof params.id === "string" ? params.id : null;
  if (!hostId || !id) return null;
  if (screen === "thread" || screen === "chat") return { key: `${hostId}/${id}`, hostId, id, on: "reader" };
  if (screen === "terminal" || screen === "shell") return { key: `${hostId}/${id}`, hostId, id, on: "terminal" };
  return null;
}
