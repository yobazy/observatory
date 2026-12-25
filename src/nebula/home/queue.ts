// Home's Decide, in order: one question at a time. What holds up a turn (a
// prompt in a terminal) goes first, then other questions, the oldest first;
// among equals, the project you're on is finished before the next one. Also
// what a question asks, as a key: the same thread asking something else is
// another question, to put off, answer or count on its own. Pure, tested in
// tests/homeDecideQueue.test.mjs.
import { askHash } from "../askVersions.ts";
import type { Waiting } from "../waiting.ts";

type Asked = Pick<Waiting, "agent" | "prompt" | "n" | "card" | "earlier">;

/** What a thread asks, whichever reply says it: its decisions' own words. A
 *  reply with none is told by where it is, a prompt by when it came up. */
export function contentOf(w: Asked): string {
  if (w.prompt) return `p${w.agent.status_changed_at}`;
  const asks = w.card?.asks ?? [];
  if (asks.length) return asks.map(askHash).join(".");
  return `n${w.n}${w.earlier.map((d) => `-${d.entry}`).join("")}`;
}

/** One question, as Home remembers it. */
export const questionKey = (w: Asked) => `${w.agent.id}|${contentOf(w)}`;

export interface Row<W extends Asked = Waiting> {
  w: W;
  /** The project it's listed under. */
  project: string;
}

/** The questions to decide, first to last. `current` is the project of the
 *  one on screen, or the last one answered. */
export function hubOrder<W extends Asked>(rows: readonly Row<W>[], current: string | null): Row<W>[] {
  return [...rows].sort(
    (a, b) =>
      Number(b.w.prompt) - Number(a.w.prompt) ||
      Number(b.project === current) - Number(a.project === current) ||
      a.w.agent.status_changed_at - b.w.agent.status_changed_at ||
      a.w.agent.id.localeCompare(b.w.agent.id),
  );
}

/** "2 of 4": those done since you started count, so it moves on as you do. */
export const placeOf = (done: number, left: number) => `${done + 1} of ${done + Math.max(left, 1)}`;
