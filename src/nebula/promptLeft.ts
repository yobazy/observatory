// Whether a choice made at a thread's prompt took: the prompt has gone, or
// the thread has moved on. Said as answered only then.
import { askKey, type Question } from "./question";
import { findQuestion, readScreen } from "./screen";
import { getState } from "./store";
import type { Agent } from "./types";

const FOR_MS = 6_000;
const LOOK_MS = 300;

export async function promptLeft(agent: Agent, q: Question, opts: { unwrap?: boolean } = {}): Promise<boolean> {
  const until = Date.now() + FOR_MS;
  for (;;) {
    const now = getState().agents[agent.id];
    if (!now || now.status_changed_at !== agent.status_changed_at) return true;
    const lines = await readScreen(now, undefined, opts).catch(() => null);
    const asks = lines && findQuestion(lines);
    if (lines && (!asks || askKey(asks) !== askKey(q))) return true;
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, LOOK_MS));
  }
}
