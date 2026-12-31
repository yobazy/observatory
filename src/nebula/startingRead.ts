// A thread just started with words, before its agent has begun a log to read:
// its Read view waits for that rather than showing the terminal for a second
// or two and then changing. Only for so long, and not once the terminal has
// something to tell you: a prompt to answer, or that it ended.
import { useEffect, useSyncExternalStore } from "react";
import { isGeminiAgent } from "./gemini.ts";
import type { Agent } from "./types";

/** How long the log gets to begin. */
export const LOG_MS = 20_000;

const begun = new Map<string, { text: string; at: number }>();
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

/** Thread `id` was started on `text`. */
export function noteBegun(id: string, text: string, now = Date.now()) {
  for (const [k, b] of begun) if (now - b.at > LOG_MS) begun.delete(k);
  begun.set(id, { text, at: now });
  tell();
}

/** What `agent` was started on, while there's a log to wait for; else null. */
export function waitsForLog(agent: Agent | undefined, now = Date.now()): string | null {
  const b = agent && begun.get(agent.id);
  if (!b || agent.session_id || agent.archived || !agent.alive || agent.status === "needs_feedback") return null;
  // The agents whose log the app reads (TurnStrip.tsx `hasLog`).
  if (agent.kind !== "claude" && agent.kind !== "codex" && agent.kind !== "open_code" && !isGeminiAgent(agent)) return null;
  return now - b.at < LOG_MS ? b.text : null;
}

export function useWaitsForLog(agent: Agent | undefined): string | null {
  const read = () => waitsForLog(agent);
  const text = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), read);
  const at = agent && begun.get(agent.id)?.at;
  useEffect(() => {
    if (text === null || !at) return;
    const t = setTimeout(tell, Math.max(0, at + LOG_MS - Date.now()) + 20);
    return () => clearTimeout(t);
  }, [text, at]);
  return text;
}
