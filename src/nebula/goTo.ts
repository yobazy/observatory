// Go to (S104): one search over projects and threads, for the phone web
// view's sheet and the iPhone app's (S107). With nothing typed it lists what
// needs you, then what's new, then the most recent; typed, it matches names
// first at a word's start, then inside a word, then the letters in order,
// and the same in the extra text (a branch, the latest prompt's first line).
// No imports, so the iPhone app can take it as it is.

export type GoToKind = "project" | "thread";

export interface GoToItem {
  name: string;
  kind: GoToKind;
  /** Waiting on you: a question, a permission, a choice. */
  needsYou: boolean;
  /** Something new since you last opened it. */
  isNew: boolean;
  /** The machine it's on, or null when that goes without saying. */
  machine: string | null;
  /** When it last changed or was used, in any unit, larger is later. */
  recentAt: number;
  /** More text to match on, after the name: a branch, a prompt's first line. */
  extra?: string[];
}

/** How a query matched, best first. Lower is better. */
const Tier = { NameStart: 0, NameWord: 1, ExtraWord: 2, NameInside: 3, ExtraInside: 4, NameLetters: 5, ExtraLetters: 6 } as const;
type Tier = (typeof Tier)[keyof typeof Tier];

/** Where each word in `text` starts: after a space or punctuation, or at a
 *  capital after a small letter ("goToSheet"). */
function wordStarts(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const prev = i > 0 ? text[i - 1] : "";
    const alnum = /[\p{L}\p{N}]/u.test(c);
    if (!alnum) continue;
    if (!prev || !/[\p{L}\p{N}]/u.test(prev) || (/\p{Lu}/u.test(c) && /\p{Ll}/u.test(prev))) out.push(i);
  }
  return out;
}

/** Whether `q`'s letters appear in `text` in order. */
function letters(q: string, text: string): boolean {
  let at = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    at = text.indexOf(ch, at);
    if (at < 0) return false;
    at++;
  }
  return true;
}

/** How one word of the query matches one text: at the text's start, at a
 *  word's start, inside a word, or not. */
function wordTier(word: string, text: string): "start" | "word" | "inside" | null {
  const low = text.toLowerCase();
  if (low.startsWith(word)) return "start";
  if (wordStarts(text).some((i) => low.startsWith(word, i))) return "word";
  return low.includes(word) ? "inside" : null;
}

/** How `q` (already lowercased, trimmed) matches an item, or null. */
function tierOf(q: string, item: GoToItem): Tier | null {
  const extra = (item.extra ?? []).filter(Boolean);
  const words = q.split(/\s+/).filter(Boolean);
  // Each word of the query on its own, anywhere; the item is as good as its
  // worst word.
  let worst: Tier = Tier.NameStart;
  let all = true;
  for (const [i, w] of words.entries()) {
    const inName = wordTier(w, item.name);
    const inExtra = extra.map((e) => wordTier(w, e));
    let t: Tier | null = null;
    if (inName === "start" && i === 0) t = Tier.NameStart;
    else if (inName === "start" || inName === "word") t = Tier.NameWord;
    else if (inExtra.some((x) => x === "start" || x === "word")) t = Tier.ExtraWord;
    else if (inName === "inside") t = Tier.NameInside;
    else if (inExtra.includes("inside")) t = Tier.ExtraInside;
    if (t === null) {
      all = false;
      break;
    }
    worst = Math.max(worst, t) as Tier;
  }
  if (all) return worst;
  if (letters(q, item.name.toLowerCase())) return Tier.NameLetters;
  if (extra.some((e) => letters(q, e.toLowerCase()))) return Tier.ExtraLetters;
  return null;
}

/** Needs you, then new, then the rest. */
const urgency = (i: GoToItem) => (i.needsYou ? 0 : i.isNew ? 1 : 2);

const byUrgency = (a: GoToItem, b: GoToItem) => urgency(a) - urgency(b) || b.recentAt - a.recentAt || a.name.localeCompare(b.name);

/** `items` in the order Go to lists them, without those that don't match.
 *  With no query: needs you, new, then the most recent. With one: the best
 *  match first (a name starting with it, then a word in the name, then a
 *  word in the extra text, then inside a word, then its letters in order),
 *  and within one kind of match, needs you, new, then recent. */
export function rank<T extends GoToItem>(query: string, items: readonly T[]): T[] {
  return rankScored(query, items).map((s) => s.item);
}

/** `rank`, with how well each matched: `tier` 0 is a name starting with the
 *  query, and a larger tier a weaker kind of match (all 0 with no query).
 *  Saying-what-you-want (intent.ts) reads it to tell a clear winner. */
export function rankScored<T extends GoToItem>(query: string, items: readonly T[]): { item: T; tier: number }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items].sort(byUrgency).map((item) => ({ item, tier: 0 }));
  const scored: { item: T; tier: Tier }[] = [];
  for (const item of items) {
    const tier = tierOf(q, item);
    if (tier !== null) scored.push({ item, tier });
  }
  return scored.sort((a, b) => a.tier - b.tier || byUrgency(a.item, b.item));
}

/** The words at a row's right: "Needs you", "New", and the machine's name
 *  when there's more than one machine ("Needs you · pc"). Empty when
 *  there's nothing to say. */
export function goToLabel(item: GoToItem, manyMachines: boolean): string {
  const state = item.needsYou ? "Needs you" : item.isNew ? "New" : null;
  return [state, manyMachines ? item.machine : null].filter(Boolean).join(" · ");
}

/** The thread to go to from `current` when another waits on you: the one
 *  after it in `waiting`'s order, going round, else the first. Null when no
 *  other thread waits. */
export function nextWaiting<T extends { id: string }>(waiting: readonly T[], current: string | null): T | null {
  const others = waiting.filter((w) => w.id !== current);
  if (!others.length) return null;
  const at = waiting.findIndex((w) => w.id === current);
  return at < 0 ? others[0] : waiting[(at + 1) % waiting.length];
}
