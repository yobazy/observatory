// A thread whose latest reply asks nothing, with decisions its earlier
// replies left open: in Decisions those are what its card asks, one at a time
// as any card's are (InboxItem.tsx), numbered from 1 across the replies, and
// each answer goes back to the reply that asked. Pure, tested in
// tests/carriedAsks.test.mjs.
import { draftStale, unmarked, type Answer, type Earlier } from "./inboxAnswers.ts";
import { asksYou, typedAnswers, type Ask, type Card } from "./replycard.ts";

export interface CarriedAsk {
  /** The reply that asked it, and its number there. */
  entry: number;
  n: number;
  quote: string;
  /** How many of that reply's are still open. */
  of: number;
  /** As the card asks it, with its number here. */
  ask: Ask;
}

/** What the card asks in place of its reply, the newest reply's first; null
 *  when the reply asks something itself, or nothing was left open. */
export function carriedAsks(card: Card, earlier: readonly Earlier[]): CarriedAsk[] | null {
  if (!earlier.length || asksYou(card)) return null;
  const all = [...earlier].reverse().flatMap((d) => d.asks.map((ask) => ({ entry: d.entry, n: ask.n, quote: d.quote, of: d.asks.length, ask })));
  return all.map((c, i) => ({ ...c, ask: { ...c.ask, n: i + 1 } }));
}

/** The same question, wherever it's numbered now. */
export const carriedId = (c: CarriedAsk) => `${c.entry}:${c.n}`;

/** A card of only those questions: what the latest reply said isn't about them. */
export const carriedCard = (card: Card, all: readonly CarriedAsk[]): Card =>
  unmarked({ ...card, headline: null, chips: [], body: "", details: null, asksNote: "", images: [], videos: [], asks: all.map((c) => c.ask) });

/** What you've picked on them, by their numbers here. */
export const carriedPicks = (all: readonly CarriedAsk[], back: Answer["back"]): Record<number, string> =>
  Object.fromEntries(all.flatMap((c) => (back[c.entry]?.[c.n] ? [[c.ask.n, back[c.entry][c.n]]] : [])));

/** `back` with `picks`, by their numbers here, said against their replies. */
export function withCarried(back: Answer["back"], all: readonly CarriedAsk[], picks: Record<number, string>): Answer["back"] {
  const out = { ...back };
  for (const c of all) if (picks[c.ask.n] !== undefined) out[c.entry] = { ...out[c.entry], [c.n]: picks[c.ask.n] };
  return out;
}

/** The answer with "2 B" typed in the box taken as a pick on the second
 *  question here: sent as it's written, it would answer whichever reply the
 *  thread thinks you mean. A pick made by hand wins, as on any card. */
export function carriedAnswer(card: Card | null, entry: number, earlier: readonly Earlier[], a: Answer): Answer {
  const all = card && carriedAsks(card, earlier);
  if (!all || !a.draft.trim() || draftStale(card, entry, a)) return a;
  const typed = typedAnswers(carriedCard(card, all), a.draft);
  if (!Object.keys(typed.picks).length) return a;
  return { ...a, draft: typed.rest, back: withCarried(a.back, all, { ...typed.picks, ...carriedPicks(all, a.back) }) };
}
