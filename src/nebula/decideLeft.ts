// What Home's Decide view left behind when it went (S189): a "Request changes"
// you were writing stays, as words for an earlier question, so Decisions asks
// before it goes with a pick. All else it kept (times put off, answers on
// their way, what was looked at) is of no use now, and goes. Run once, by
// useAnswers.ts. Tested in tests/decideLeft.test.mjs.
import type { Answer } from "./inboxAnswers.ts";

const LOOKED = "observatory.home.looked";
const GONE = [LOOKED, "observatory.home.later", "observatory.home.out", "observatory.home.typed", "observatory.home.reviewed", "observatory.home.counted"];

/** `answers`, with each comment that asked for changes on Home saying so. */
export function fromDecide(answers: Record<string, Answer>, looked: string | null): Record<string, Answer> {
  let was: Record<string, { changes?: boolean } | null>;
  try {
    was = JSON.parse(looked ?? "{}") ?? {};
  } catch {
    return answers;
  }
  return Object.fromEntries(
    Object.entries(answers).map(([id, a]) =>
      was[id]?.changes && a.draft.trim() ? [id, { ...a, draft: `None of these yet. What to change: ${a.draft.trim()}`, wrote: { on: "earlier", question: "" } }] : [id, a],
    ),
  );
}

/** The same from `store`, for `save` to keep before Decide's own records go. */
export function takeOver(answers: Record<string, Answer>, store: Pick<Storage, "getItem" | "removeItem">, save: (a: Record<string, Answer>) => void): Record<string, Answer> {
  if (!GONE.some((k) => store.getItem(k) !== null)) return answers;
  const now = fromDecide(answers, store.getItem(LOOKED));
  save(now);
  for (const k of GONE) store.removeItem(k);
  return now;
}
