// The decisions a thread's replies ask, and which of them you've answered:
// told by going through its log, as an answer is only a message of yours
// ("1 A, 2 B"). Pure, as replycard.ts is, which reads one reply.
import { wroteBefore } from "./heldAsks.ts";
import { revisions, withBefore, withRevisions } from "./askVersions.ts";
import { answersSaid, answersTo, askedBefore, asksYou, CATCH_UP, offersPick, readCard, replyQuote, type Ask, type Card } from "./replycard.ts";
import { TAKEN_BACK, turnedRound } from "./replyWords.ts";

type Lines = { n: number; kind: string; text: string }[];
const ABOUT = /^About your reply that starts "(.+)": ([^\n]+)$/gm;

/** How each reply with decisions is named to answer it later: how it starts,
 *  and when an earlier one starts the same, what it asks. */
export function quotesOf(entries: Lines): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) {
    if (e.kind !== "claude") continue;
    const { asks } = readCard(e.text);
    if (!asks.length) continue;
    const quote = replyQuote(e.text);
    const named = out.has(quote) ? `${quote} (${asks[0].text.replace(/["\n]/g, " ").slice(0, 60).trim()})` : quote;
    if (!out.has(named)) out.set(named, e.n);
  }
  return out;
}

/** The words a reply is named by when it's answered from elsewhere. */
export function quoteOf(entries: Lines, n: number): string | null {
  for (const [quote, at] of quotesOf(entries)) if (at === n) return quote;
  return null;
}

/** Lettered choices a reply offers outside a Needs you, which "1 B" then
 *  answers: on a line, "(A) … (B) …", or a line each. */
const LETTERED = /(?:^|[\s(*])\(?A[).:]?\**\s+\S[\s\S]*?(?:^|[\s(*·|/,])\(?B[).:]?\**\s+\S|^\s*(?:[-*]\s+)?\(?a[).]\s/m;
const NUMBERED = /^\s*(?:\*\*)?\d+[.)]\s/m;

/** Whether `said`, answers to a card further up, could be meant for what this
 *  reply offers: "1 B" for its own numbered letters, "B" for any letters. */
export const offersOwn = (text: string, said: string) => LETTERED.test(text) && (NUMBERED.test(text) || !/\b(?:\d|one|two|three|four|five|six)\b/i.test(said));

/** What you answered each reply's decisions with, by its entry. A message
 *  after some other one answers too, when the card has what it picks and no
 *  reply since your last one lists something newer to answer; "About your
 *  reply that starts "…": 2 B" answers the reply it names. */
export function answersGiven(entries: Lines): Record<number, Record<number, string>> {
  const out: Record<number, Record<number, string>> = {};
  const quoted = quotesOf(entries);
  const asked = new Map<number, Ask[]>();
  let card: { n: number; asks: Ask[]; heard: boolean; just?: boolean } | null = null;
  // What's been listed since you last spoke, after the card.
  let since = "";
  for (const e of entries) {
    if (e.kind === "claude") {
      const { asks } = readCard(e.text);
      asked.set(e.n, asks);
      if (asks.length && (asks.some((a) => a.options.length) || !card)) {
        card = { n: e.n, asks, heard: false };
        since = "";
      } else since += `\n${e.text}`;
    } else if (e.kind === "you") {
      if (wroteBefore(e.text)) continue;
      for (const m of e.text.matchAll(ABOUT)) {
        const n = quoted.get(m[1]);
        if (n !== undefined) out[n] = { ...out[n], ...answersTo(asked.get(n) ?? [], m[2]) };
      }
      if (!card) continue;
      const own = e.text.replace(ABOUT, "").trim();
      const { asks, heard } = card;
      // "Wait, no", next after answering its one yes or no.
      const only = asks.length === 1 && card.just && !since.includes("?") && out[card.n]?.[asks[0].n] ? turnedRound(asks[0], own) : null;
      if (only) out[card.n] = { ...out[card.n], [asks[0].n]: only };
      // "I changed my mind", with nothing in its place: it's open again.
      else if (asks.length === 1 && card.just && !since.includes("?") && TAKEN_BACK.test(own) && !Object.keys(answersTo(asks, own, true)).length) {
        const { [asks[0].n]: _, ...left } = out[card.n] ?? {};
        out[card.n] = left;
      }
      // A message pointing at a reply says which first, then the answers.
      const said = answersTo(asks, own, !heard && !since.trim() ? true : since.includes("?") ? false : "own");
      const got = Object.keys(said).length ? said : answersSaid(own.split(/\n\s*\n/).slice(1).join("\n\n"));
      const offers = (n: string, l: string) => asks.some((a) => a.n === Number(n) && offersPick(a, l));
      // A letter it doesn't offer is a slip ("2 D", heard for "2 B"), so that one stays open.
      const slip = (n: string, l: string) => l.length === 1 && asks.some((a) => a.n === Number(n) && a.options.length > 0);
      const its = Object.entries(got).filter(([n, l]) => (offers(n, l) ? !offersOwn(since, own) : asks.some((a) => a.options.length) && !asks.some((a) => a.n === Number(n)) ? false : !slip(n, l) && !heard && !LETTERED.test(since) && !NUMBERED.test(since)));
      // "2 B" to a card with no 2 is for the newest one before it that has.
      for (const [n, l] of Object.entries(got)) {
        if (asks.some((a) => a.n === Number(n)) || !asks.some((a) => a.options.length) || offersOwn(since, own)) continue;
        const to = [...asked].reverse().find(([k, its]) => k < card!.n && !out[k]?.[Number(n)] && its.some((a) => a.n === Number(n) && offersPick(a, l)));
        if (to) out[to[0]] = { ...out[to[0]], [n]: l };
      }
      // "1 A, 2 no", in words, the same.
      for (const [k, its] of asks.some((a) => a.options.length) && !offersOwn(since, own) ? [...asked].reverse() : []) {
        const older = k < card.n ? its.filter((a) => a.options.length && !out[k]?.[a.n] && !got[a.n] && !asks.some((x) => x.n === a.n) && new RegExp(`\\b${a.n}\\b`).test(own)) : [];
        for (const [n, l] of Object.entries(older.length ? answersTo(older, own, "own") : {})) if (older.some((a) => a.n === Number(n) && offersPick(a, l))) out[k] = { ...out[k], [n]: l };
      }
      // Late, it's an answer only when all of it fits.
      if (its.length && (!heard || its.length === Object.keys(got).length)) out[card.n] = { ...out[card.n], ...Object.fromEntries(its) };
      card.just = !!only || its.length > 0;
      card.heard = true;
      since = "";
    }
  }
  return out;
}

/** Decisions earlier replies asked that you haven't answered, newest last,
 *  for the reader to keep in view. The latest reply's own are on its card,
 *  so they don't count. A reply another replaced before you said anything
 *  goes with it, unless `replaced` keeps it: a chat's next reply is often
 *  about something else. */
export function openDecisions(entries: Lines, latest: number, replaced = false): { entry: number; quote: string; asks: Ask[] }[] {
  const given = answersGiven(entries);
  const names = new Map([...quotesOf(entries)].map(([quote, n]) => [n, quote]));
  const out: { entry: number; quote: string; asks: Ask[] }[] = [];
  let pending: (typeof out)[number] | null = null;
  const file = () => {
    if (pending) out.push(pending);
    pending = null;
  };
  for (const e of entries) {
    if (e.kind === "claude") {
      const asks = readCard(e.text).asks.filter((a) => a.options.length);
      if (!asks.length) continue;
      if (replaced) file();
      if (e.n !== latest) pending = { entry: e.n, quote: names.get(e.n) ?? replyQuote(e.text), asks: asks.filter((a) => !given[e.n]?.[a.n]) };
    } else if (e.kind === "you" && e.text.trim() === CATCH_UP) {
      // The reply to it says again whatever is still open.
      out.length = 0;
      pending = null;
    } else if (e.kind === "you") file();
  }
  if (replaced) file();
  // One a later reply asks again lives on there, as the newest version.
  const marks: ReturnType<typeof revisions> = out.length ? revisions(entries) : new Map();
  return out.map((o) => ({ ...o, asks: o.asks.filter((a) => marks.get(o.entry)?.[a.n] !== "superseded") })).filter((o) => o.asks.length);
}

/** What a thread waits on you for, as Decisions lists it. */
export interface Pending {
  /** Its latest reply. */
  n: number;
  card: Card;
  /** What you said that set this turn off, for remembering what it's about. */
  asked: string;
  /** Decisions earlier replies asked that you haven't answered. */
  earlier: ReturnType<typeof openDecisions>;
}

/** What a thread is waiting on you to decide: its latest reply, when that
 *  has a Needs you and nothing you said came after it, with any decisions
 *  left open before it. Earlier ones alone count only while the latest
 *  reply keeps the thread open; one that says it's safe to close, or ends
 *  without a verdict, has moved past them. */
export function pendingCard(entries: { n: number; kind: string; text: string }[]): Pending | null {
  const last = [...entries].reverse().find((e) => e.kind === "claude" || e.kind === "you");
  if (!last || last.kind !== "claude") return null;
  const card = readCard(last.text);
  const open = card.verdict?.tone === "wait" || card.verdict?.tone === "bad";
  // A reply that says it's safe to close has moved past what was asked before.
  const earlier = card.verdict?.tone === "done" ? [] : openDecisions(entries, last.n);
  if (!asksYou(card) && !(earlier.length && open)) return null;
  const marked = withRevisions(withBefore(card, entries, last.n), revisions(entries).get(last.n));
  return { n: last.n, card: marked, asked: askedBefore(entries, last.n), earlier };
}
