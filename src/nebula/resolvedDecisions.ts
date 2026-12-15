// Decisions you answered from the Decisions panel, for its folded "Resolved ·
// N" at the end of the queue: what was asked, what you said and when, kept a
// day. The pure part; the panel keeps the list in localStorage.

export interface Resolved {
  /** The thread's agent id. */
  id: string;
  /** Its name when you answered, for a thread gone since. */
  name: string;
  /** What it asked: its first question, or what a terminal prompt was about. */
  question: string;
  /** What you picked or typed, short; empty for a terminal prompt's key. */
  said: string;
  at: number;
}

/** How long an answered decision stays under Resolved. */
export const RESOLVED_MS = 24 * 60 * 60_000;
const KEEP = 100;

const fresh = (r: Resolved, now: number) => now - r.at < RESOLVED_MS;

/** `list` with `r` at the front, the same answer recorded twice once, and
 *  anything older than a day dropped. */
export function withResolved(list: Resolved[], r: Resolved, now: number): Resolved[] {
  const same = (x: Resolved) => x.id === r.id && x.question === r.question && x.said === r.said && Math.abs(x.at - r.at) < 5_000;
  return [r, ...list.filter((x) => !same(x))].filter((x) => fresh(x, now)).slice(0, KEEP);
}

/** What's answered in the last day, newest first. */
export const resolvedSince = (list: Resolved[], now: number): Resolved[] => list.filter((r) => fresh(r, now)).sort((a, b) => b.at - a.at);

export function readResolved(raw: string | null): Resolved[] {
  try {
    const got = JSON.parse(raw ?? "[]");
    if (!Array.isArray(got)) return [];
    return got.filter(
      (r): r is Resolved =>
        typeof r?.id === "string" && typeof r?.name === "string" && typeof r?.question === "string" && typeof r?.said === "string" && typeof r?.at === "number",
    );
  } catch {
    return [];
  }
}
