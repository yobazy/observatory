// Go to (S104 on the phone web view, S107 in the iPhone app), as Claude
// Duet's palette: one search over projects and threads. With no text, what
// needs you comes first, then what's new since you last looked, then the
// most recent. With text, a fuzzy match where a word that starts with what
// you typed beats one that only contains it, and a name beats the extra
// text (a branch, the latest prompt). Pure and framework-free, so the
// desktop, the web view and the phone share it.

export type GoToKind = "project" | "thread";

export interface GoToItem {
  /** Unique in the list. */
  id: string;
  kind: GoToKind;
  name: string;
  /** Waits on you: a decision, a prompt. */
  needsYou?: boolean;
  /** Something came since you last opened it. */
  isNew?: boolean;
  /** The machine it's on, to label it with; null or unset when that needs no saying. */
  machine?: string | null;
  /** When it last did something, ms. */
  recentAt?: number;
  /** More it's found by: a branch, a project's name, the latest prompt's first line. */
  extra?: readonly string[];
}

/** How well one word of the query matches, lower is better; null for no match. */
const TIER = {
  namePrefix: 0,
  nameWord: 1,
  nameInside: 2,
  extraWord: 3,
  extraInside: 4,
  nameFuzzy: 5,
} as const;

/** Lowercased, accents off, so "Café" is found by "cafe"; one character
 *  for each, so a position found in the original holds in it. */
const fold = (s: string) =>
  s
    .split("")
    .map((c) => {
      const low = (c.normalize("NFD")[0] ?? c).toLowerCase();
      return low.length === 1 ? low : c;
    })
    .join("");

/** Where each word starts: after a space or punctuation, at a lower-to-upper
 *  change ("goToView"), and at a letter after a digit or a digit after a letter. */
function wordStarts(raw: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (!/[\p{L}\p{N}]/u.test(c)) continue;
    const p = i ? raw[i - 1] : "";
    if (!p || !/[\p{L}\p{N}]/u.test(p) || (/\p{Ll}/u.test(p) && /\p{Lu}/u.test(c)) || (/\p{N}/u.test(p) !== /\p{N}/u.test(c))) out.push(i);
  }
  return out;
}

/** The letters of `q` in order in `t`, each at a word start or right after the last. */
function fuzzy(q: string, t: string, starts: ReadonlySet<number>): boolean {
  let at = 0;
  let prev = -2;
  for (const ch of q) {
    let found = -1;
    for (let i = at; i < t.length; i++) {
      if (t[i] === ch && (starts.has(i) || i === prev + 1)) {
        found = i;
        break;
      }
    }
    if (found < 0) return false;
    prev = found;
    at = found + 1;
  }
  return true;
}

function tierIn(word: string, name: string, extra: readonly string[]): number | null {
  const n = fold(name);
  if (n.startsWith(word)) return TIER.namePrefix;
  const starts = wordStarts(name);
  if (starts.some((i) => n.startsWith(word, i))) return TIER.nameWord;
  if (n.includes(word)) return TIER.nameInside;
  let best: number | null = null;
  for (const e of extra) {
    const x = fold(e);
    if (wordStarts(e).some((i) => x.startsWith(word, i))) return TIER.extraWord;
    if (x.includes(word)) best = TIER.extraInside;
  }
  if (best !== null) return best;
  return fuzzy(word, n, new Set(starts)) ? TIER.nameFuzzy : null;
}

/** How well `query` matches an item, lower is better; null when it doesn't.
 *  Every word of the query has to match; the worst word decides. */
export function matchScore(query: string, item: Pick<GoToItem, "name" | "extra">): number | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  let worst = 0;
  let sum = 0;
  for (const w of words) {
    const t = tierIn(w, item.name, item.extra ?? []);
    if (t === null) return null;
    worst = Math.max(worst, t);
    sum += t;
  }
  // The worst word first, then the rest, then a shorter name (a closer fit).
  return worst * 1000 + sum * 10 + Math.min(item.name.length, 9) / 10;
}

/** Needs you, then new, then the most recent. */
function byStanding(a: GoToItem, b: GoToItem): number {
  return Number(!!b.needsYou) - Number(!!a.needsYou) || Number(!!b.isNew) - Number(!!a.isNew) || (b.recentAt ?? 0) - (a.recentAt ?? 0);
}

/** The items for `query`, best first; those that don't match are left out.
 *  With no text, every item, needs you → new → recent. Ties keep the order given. */
export function rank<T extends GoToItem>(query: string, items: readonly T[]): T[] {
  if (!query.trim()) return items.map((it, i) => ({ it, i })).sort((a, b) => byStanding(a.it, b.it) || a.i - b.i).map((x) => x.it);
  const scored: { it: T; s: number; i: number }[] = [];
  items.forEach((it, i) => {
    const s = matchScore(query, it);
    if (s !== null) scored.push({ it, s, i });
  });
  return scored.sort((a, b) => a.s - b.s || byStanding(a.it, b.it) || a.i - b.i).map((x) => x.it);
}

/** The label at a row's right: "Needs you", "New", and the machine, joined
 *  with " · " ("Needs you · pc"); "" for none. */
export function goToLabel(item: Pick<GoToItem, "needsYou" | "isNew" | "machine">): string {
  return [item.needsYou ? "Needs you" : item.isNew ? "New" : null, item.machine || null].filter(Boolean).join(" · ");
}
