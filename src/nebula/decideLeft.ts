// What Home's Decide view left behind when it went (S189). A "Request changes"
// you were writing stays on its card in Decisions, with its options declined,
// as it would have been sent from Home: a letter picked before, or one filled
// in for you, would say the opposite. All else Decide kept (times put off,
// answers on their way, what was looked at) is of no use now, and goes. Run
// once, by useAnswers.ts. Tested in tests/decideLeft.test.mjs.
import type { Answer } from "./inboxAnswers.ts";
import { DECLINE } from "./replyAnswers.ts";

const LOOKED = "observatory.home.looked";
const GONE = [LOOKED, "observatory.home.later", "observatory.home.out", "observatory.home.typed", "observatory.home.reviewed", "observatory.home.counted"];

/** A question as Decide last showed it: `of` is its decisions' hashes
 *  (askVersions.ts askHash), joined by dots. */
interface Looked {
  of: string;
  n: number;
  asks: { n: number; options: unknown[] }[];
  changes?: boolean;
}

/** `a`, asking for changes to the question in `was`. */
function declined(a: Answer, was: Looked): Answer {
  const hashes = was.of.split(".");
  const asks = was.asks.map((q, i) => ({ ...q, hash: hashes[i] ?? "" })).filter((q) => q.options.length);
  // An answer you wrote instead of picking goes along in the box.
  const written = asks.map((q) => a.picks[q.n]?.trim() ?? "").filter((t) => t && t !== DECLINE && !/^[A-Z]$/.test(t));
  return {
    ...a,
    draft: [a.draft.trim(), ...written].join("\n"),
    picks: { ...a.picks, ...Object.fromEntries(asks.map((q) => [q.n, DECLINE])) },
    // The version it was said of: if the question has changed, this doesn't go.
    seen: { ...a.seen, ...Object.fromEntries(asks.map((q) => [q.n, { entry: was.n, hash: q.hash }])) },
  };
}

/** `answers`, with each one that asked for changes on Home saying so. */
export function fromDecide(answers: Record<string, Answer>, looked: string | null): Record<string, Answer> {
  let was: Record<string, Looked | null>;
  try {
    was = JSON.parse(looked ?? "{}") ?? {};
  } catch {
    return answers;
  }
  return Object.fromEntries(
    Object.entries(answers).map(([id, a]) => {
      const l = was[id];
      const whole = l?.changes && typeof l.of === "string" && Array.isArray(l.asks) && l.asks.every((q) => Array.isArray(q?.options));
      // Picked since on a newer question: that stands.
      const newer = whole && Object.values(a.seen).some((v) => v.entry > l.n);
      return [id, whole && !newer && a.draft.trim() ? declined(a, l) : a];
    }),
  );
}

/** The same from `store`, for `save` to keep before Decide's own records go.
 *  When it can't be kept they stay, for the next launch to try again. */
export function takeOver(answers: Record<string, Answer>, store: Pick<Storage, "getItem" | "removeItem">, save: (a: Record<string, Answer>) => void): Record<string, Answer> {
  if (!GONE.some((k) => store.getItem(k) !== null)) return answers;
  const now = fromDecide(answers, store.getItem(LOOKED));
  try {
    save(now);
    for (const k of GONE) store.removeItem(k);
  } catch {
    // Kept while the app runs.
  }
  return now;
}
