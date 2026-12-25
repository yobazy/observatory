// What you answered in Decisions that its thread doesn't have, for the foot of
// the page and its finished screen, which must agree (InboxMoving.tsx). Pure,
// tested in tests/notArrived.test.mjs.
import type { Handoff } from "./answerOut.ts";

/** Words for a prompt that has gone, kept from before they're typed until
 *  their thread has them: the prompt took its card with it. */
export interface Said {
  agent: string;
  text: string;
  at: number;
  /** Its log just before they were typed; none while they weren't. */
  before?: Handoff["before"];
}

export interface Missing {
  id: string;
  agent: string;
  at: number;
  /** "answer": a card's, which may still be up to show. */
  what: "words" | "answer";
  why?: string;
}

/** Newest first. `going`: words being sent right now, by id. `focus`: the
 *  card on screen, which says it itself. A thread that's archived, or isn't
 *  listed, has nothing to go back to: said again if it's back. */
export function notArrived(at: {
  words: Readonly<Record<string, Said>>;
  going: ReadonlySet<string>;
  outs: Readonly<Record<string, Handoff & { key: string }>>;
  agents: Readonly<Record<string, { archived?: boolean } | undefined>>;
  focus: string | null;
}): Missing[] {
  return [
    ...Object.entries(at.words).filter(([id]) => !at.going.has(id)).map(([id, w]): Missing => ({ id, agent: w.agent, at: w.at, what: "words" })),
    ...Object.values(at.outs)
      .filter((h) => (h.phase === "failed" || h.phase === "unknown") && h.key !== at.focus)
      .map((h): Missing => ({ id: h.id, agent: h.agent, at: h.at, what: "answer", why: h.why })),
  ]
    .filter((m) => at.agents[m.agent] && !at.agents[m.agent]!.archived)
    .sort((a, b) => b.at - a.at);
}
