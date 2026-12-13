// How the Decisions tab shows its list (Decisions round 1): each option as
// a short chip, the reply's own picks for one tap, the backlog split into
// what's waiting now and what's older, and the project and machine
// filters. Which threads are listed, and in what order, stays the shared
// rules' (waiting.ts); this only arranges them. Pure, so its tests run
// under Node.
import { ENDS_MARKED, MARKED, suggested, type Card } from "@shared/nebula/replycard";
import type { Decision } from "@shared/nebula/waiting";
import { liveAsks, type Picks } from "./replyCards";

/** An option as its chip says it: short, without the reply's "(recommended …)". */
export interface ChipText {
  /** For the chip: its first clause, markup and the pick mark taken out. */
  short: string;
  /** Cut short: the whole of it is for a long press or the opened card. */
  cut: boolean;
}

/** Past this a chip's text is cut at a clause break, when there's one… */
const CHIP_CHARS = 48;
/** …that comes within about two lines of a chip. */
const CHIP_BREAK = 90;

/** "Fill it in from the account's default, and flag it (Recommended — …)"
 *  → "Fill it in from the account's default…": what a chip needs to be
 *  told apart from its neighbours. The star says it's the pick. */
export function chipText(label: string): ChipText {
  const plain = label
    .replace(new RegExp(`\\s*(?:\\*|_)?${MARKED.source}(?:\\*|_)?`, "gi"), "")
    .replace(ENDS_MARKED, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|[.,;:!?]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .replace(/[\s,;:–—-]+$/, "")
    .trim();
  if (plain.length <= CHIP_CHARS) return { short: plain, cut: false };
  // The first break after a few words: a comma, a semicolon, a dash, a bracket.
  const at = [...plain.matchAll(/,\s|;\s|\s[—–-]\s|\s\(|:\s|\.\s/g)].map((m) => m.index!).find((i) => i >= 12 && i <= CHIP_BREAK);
  return at === undefined ? { short: plain, cut: true } : { short: `${plain.slice(0, at).trim()}…`, cut: true };
}

/** A question as a folded card says it, on one line (clamped there):
 *  "**Where the note lives.** Before starting a new thread…" is its bold
 *  lead alone, since the rest is why; anything else whole, its line breaks
 *  folded. */
export function askLine(text: string): string {
  const flat = text.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
  const lead = /^(\*\*|__)(.{6,}?)\1\s*(.*)$/.exec(flat);
  return lead && lead[3].trim() ? `${lead[1]}${lead[2]}${lead[1]}` : flat;
}

/** The reply's own picks for its live lettered decisions, and whether they
 *  answer the whole card: every decision it asks has one, and none asks
 *  something only words answer. Only then may one tap send them. */
export function recommendedOf(card: Card): { picks: Picks; complete: boolean } {
  const live = liveAsks(card);
  const rec = suggested(card);
  const picks: Picks = {};
  for (const a of live) if (rec[a.n]) picks[a.n] = rec[a.n];
  const open = card.asks.filter((a) => !a.superseded);
  const complete = live.length > 0 && live.length === open.length && live.every((a) => picks[a.n]);
  return { picks, complete };
}

/** A card waiting longer than this is under Older; a prompt never is. */
export const OLDER_MS = 3 * 3600_000;
/** "Put away everything older than a day". */
export const DAY_MS = 24 * 3600_000;

const waitedMs = (d: Decision, now: number) => now - d.agent.status_changed_at;

/** Waiting now (every prompt, and cards asked in the last few hours) and
 *  Older, each in the list's own order. */
export function triage(list: readonly Decision[], now: number): { fresh: Decision[]; older: Decision[] } {
  const fresh: Decision[] = [];
  const older: Decision[] = [];
  for (const d of list) (!d.w.prompt && waitedMs(d, now) > OLDER_MS ? older : fresh).push(d);
  return { fresh, older };
}

/** The cards "Put away older than a day" takes: not prompts, which hold
 *  up a turn in a terminal. */
export const olderThanDay = (list: readonly Decision[], now: number) => list.filter((d) => !d.w.prompt && waitedMs(d, now) > DAY_MS);

export interface Filter {
  /** A project's name, as its chip says it. */
  project: string | null;
  hostId: string | null;
}

export const NO_FILTER: Filter = { project: null, hostId: null };

export interface Facet {
  key: string;
  label: string;
  count: number;
}

/** The chips over the list: each project and each machine with how many
 *  wait there, most first; none of a kind when there's only one. `nameOf`
 *  is a decision's project name as the app groups projects. */
export function facetsOf(list: readonly Decision[], nameOf: (d: Decision) => string | null): { projects: Facet[]; machines: Facet[] } {
  const count = (pairs: [string, string][]) => {
    const m = new Map<string, Facet>();
    for (const [key, label] of pairs) {
      const f = m.get(key) ?? { key, label, count: 0 };
      f.count++;
      m.set(key, f);
    }
    const out = [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return out.length > 1 ? out : [];
  };
  return {
    projects: count(list.flatMap((d) => { const n = nameOf(d); return n ? [[n, n] as [string, string]] : []; })),
    machines: count(list.map((d) => [d.hostId, d.hostName] as [string, string])),
  };
}

/** The decisions a filter keeps. */
export const filtered = (list: readonly Decision[], f: Filter, nameOf: (d: Decision) => string | null) =>
  list.filter((d) => (!f.project || nameOf(d) === f.project) && (!f.hostId || d.hostId === f.hostId));
