// The same decision across a thread's replies (replycard.ts reads each
// one): what an earlier asking said that a later one dropped, which asking
// is the newest, and which version a pick was made on, so an answer only
// goes to the version you saw.

import { readCard, type Ask, type Card } from "./replycard.ts";
import { optionText } from "./askOptions.ts";

/** The question an ask is about, to know it again when a later reply asks
 *  it in fewer words: its bold lead, else its first sentence. */
const BOLD_LEAD = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)/;
const afterLead = (text: string) => text.replace(BOLD_LEAD, "");

export function askKey(text: string): string {
  const bold = BOLD_LEAD.exec(text);
  const lead = bold ? bold[1] : (/^.*?[?.!:](?=\s|$)/.exec(text.trim())?.[0] ?? text);
  return lead.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const sentences = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .split(/(?<=[.?!])\s+(?=[A-Z*_`"“(])/)
    .map((s) => s.trim())
    .filter(Boolean);

const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The latest reply's decisions, each with what earlier replies said about
 *  the same question that it no longer does: the reason it's being asked,
 *  dropped as the question is asked again and again. The first time it was
 *  asked is where the why usually is; later askings add only where things
 *  stand. */
export function withBefore(card: Card, entries: { n: number; kind: string; text: string }[], n: number): Card {
  if (!card.asks.length) return card;
  const earlier = entries.filter((e) => e.kind === "claude" && e.n < n).map((e) => readCard(e.text).asks);
  const asks = card.asks.map((a) => {
    const key = askKey(a.text);
    if (!key) return a;
    const now = bare(a.text);
    for (const list of earlier)
      for (const b of list) {
        if (askKey(b.text) !== key) continue;
        // Past the question itself, which this one says already, and any
        // options it wrote out on a line of their own.
        const extra = sentences(afterLead(b.text))
          .slice(BOLD_LEAD.test(b.text) ? 0 : 1)
          .filter((s) => !/^(?:\*\*|__)?A\b.*·\s*(?:\*\*|__)?B\b/.test(s))
          .filter((s) => bare(s).length >= 12 && !now.includes(bare(s)));
        if (extra.length) return { ...a, before: extra.join(" ") };
      }
    return a;
  });
  return { ...card, asks };
}

/** Where each decision stands against the same question asked in other
 *  replies (matched as "When first asked:" matches them): by reply, then
 *  decision, "superseded" when a later reply asks it again, "revised" on
 *  the newest asking of one asked before. One asked once isn't listed. */
export function revisions(entries: { n: number; kind: string; text: string }[]): Map<number, Record<number, "revised" | "superseded">> {
  const asked = entries
    .filter((e) => e.kind === "claude")
    .map((e) => ({ entry: e.n, asks: readCard(e.text).asks.filter((a) => a.options.length).map((a) => ({ n: a.n, key: askKey(a.text) })) }));
  // The newest asking of each question, and how many replies asked it.
  const newest = new Map<string, { entry: number; n: number }>();
  const replies = new Map<string, Set<number>>();
  for (const r of asked)
    for (const a of r.asks) {
      if (!a.key) continue;
      newest.set(a.key, { entry: r.entry, n: a.n });
      replies.set(a.key, (replies.get(a.key) ?? new Set()).add(r.entry));
    }
  const out = new Map<number, Record<number, "revised" | "superseded">>();
  for (const r of asked)
    for (const a of r.asks) {
      if (!a.key || replies.get(a.key)!.size < 2) continue;
      const last = newest.get(a.key)!;
      const mark = last.entry !== r.entry ? "superseded" : last.n === a.n ? "revised" : null;
      if (mark) out.set(r.entry, { ...out.get(r.entry), [a.n]: mark });
    }
  return out;
}

/** The card with its decisions marked as `revisions` read them. */
export function withRevisions(card: Card, marks: Record<number, "revised" | "superseded"> | undefined): Card {
  if (!marks) return card;
  const asks = card.asks.map((a) => (marks[a.n] ? { ...a, [marks[a.n]]: true } : a));
  return { ...card, asks };
}

/** Which version of a decision was on screen when you picked: the reply it
 *  was on, and its question and options as a hash. */
export interface Seen {
  entry: number;
  hash: string;
}

/** A decision's question and options as a short hash, blind to Markdown,
 *  case and spacing, so only a change in what it asks changes it. */
export function askHash(a: Ask): string {
  const said = [bare(a.text), ...a.options.map((o) => `${o.letter} ${bare(optionText(o))}`)].join("\n");
  // FNV-1a, 32 bits.
  let h = 0x811c9dc5;
  for (let i = 0; i < said.length; i++) h = Math.imul(h ^ said.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** The version of decision `n` on reply `entry`'s card, to keep with a pick. */
export function seenOf(card: Card, entry: number, n: number): Seen | null {
  const a = card.asks.find((x) => x.n === n);
  return a ? { entry, hash: askHash(a) } : null;
}

/** The decisions you picked on a version that isn't the one up now: the
 *  reply was replaced, a newer one came, or it asks differently. Their
 *  answers mustn't go; you pick again on what's there. Picks with no
 *  record of where they were made (typed ones) aren't checked. */
export function stalePicks(picks: Record<number, string>, seen: Record<number, Seen>, entry: number, card: Card | null): number[] {
  return Object.entries(picks)
    .filter(([n, l]) => l && seen[Number(n)])
    .filter(([n]) => {
      const was = seen[Number(n)];
      const now = card?.asks.find((a) => a.n === Number(n));
      return !now || was.entry !== entry || was.hash !== askHash(now);
    })
    .map(([n]) => Number(n));
}
