// A decision card's picks and its Confirm (CardAsks.tsx): the reply's own
// pick filled in only when "Preselect the recommended option" is on, and
// Confirm off until something is picked. Kept free of the app so its tests
// run under plain Node.

import type { Card } from "./replycard.ts";

type Picks = Record<number, string>;

/** Your picks, and with preselect on, the reply's pick on each decision you
 *  haven't touched. One you took back ("") stays unpicked. */
export function withPreselect(picks: Picks, recommended: Picks, on: boolean): Picks {
  if (!on) return picks;
  const missing = Object.entries(recommended).filter(([n]) => !(n in picks));
  return missing.length ? { ...picks, ...Object.fromEntries(missing) } : picks;
}

/** Confirm is on once a decision still asked on the card has an answer:
 *  a letter, Decline or one written in. */
export function canConfirm(card: Card, picks: Picks): boolean {
  return card.asks.some((a) => !a.superseded && a.options.length > 0 && !!picks[a.n]?.trim());
}
