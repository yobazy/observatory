// Which question of a card Decisions shows (InboxItem.tsx): one at a time,
// then, for a card with several, all of them with your answers before they
// go. Pure, tested in tests/askSteps.test.mjs.
import type { Ask, Card } from "./replycard.ts";

/** A question by its number, or the look over all of them. */
export type Place = number | "review";
type Picks = Readonly<Record<number, string>>;

/** The questions a card can be answered on; the rest are things to do. */
export const answerable = (card: Pick<Card, "asks">): Ask[] => card.asks.filter((a) => !a.superseded && (a.options.length > 0 || !!a.own));

const open = (asks: readonly Ask[], picks: Picks) => asks.filter((a) => !picks[a.n]?.trim());

/** Where a card opens: its first question without an answer, else the look
 *  over them, or the one it has. */
export function firstPlace(asks: readonly Ask[], picks: Picks): Place {
  if (asks.length < 2) return asks[0]?.n ?? "review";
  return open(asks, picks)[0]?.n ?? "review";
}

/** Whether `at` is still a place on the card. One with nothing to pick, only
 *  something to do or read, has just "review": `firstPlace` must always hold,
 *  or its card would look for a place forever. */
export const placeHolds = (asks: readonly Ask[], at: Place): boolean => (at === "review" ? asks.length !== 1 : asks.some((a) => a.n === at));

/** Where to go once `n` is dealt with: the next one without an answer, round
 *  to those skipped before it, then the look over them. Skipping the last
 *  one open ends there too. */
export function nextPlace(asks: readonly Ask[], picks: Picks, n: number): Place {
  if (asks.length < 2) return n;
  const at = asks.findIndex((a) => a.n === n);
  const left = open(asks, picks);
  if (picks[n]?.trim()) return (left.find((a) => asks.indexOf(a) > at) ?? left[0])?.n ?? "review";
  return left.find((a) => asks.indexOf(a) > at)?.n ?? "review";
}

/** The places either side of `at`, for ← and →; null at an end. */
export function besidePlace(asks: readonly Ask[], at: Place, by: 1 | -1): Place | null {
  if (asks.length < 2) return null;
  const all: Place[] = [...asks.map((a) => a.n), "review"];
  return all[all.indexOf(at) + by] ?? null;
}
