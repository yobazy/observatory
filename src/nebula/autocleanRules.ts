// The rules a machine's clean up goes by (S160, S171), and what each would
// take now, for Settings' counts and lists. The machine finds the matches and
// decides (src-tauri autoclean/); `ruleFor` is its `Match::due`. Pure.

const DAY_MS = 24 * 60 * 60_000;
/** What turning the idle rule on starts at. */
export const IDLE_DAYS = 30;

export interface CleanRules {
  merged: boolean;
  unchanged: boolean;
  /** Days nothing happened there; null: never on age alone. */
  idleDays: number | null;
}

/** A worktree nothing holds, and what the rules go by. */
export interface CleanMatch {
  worktree: string;
  path: string;
  branch: string;
  project: string;
  head: string;
  merged: boolean;
  unchanged: boolean;
  /** When anything last happened there, once that's a day ago. */
  quiet: number | null;
}

export type CleanRule = "merged" | "unchanged" | "idle";

/** The first rule that takes it now, or null. */
export function ruleFor(m: CleanMatch, r: CleanRules, now: number): CleanRule | null {
  if (r.merged && m.merged) return "merged";
  if (m.quiet === null) return null;
  const rests = now - m.quiet;
  if (r.unchanged && m.unchanged && rests >= DAY_MS) return "unchanged";
  return r.idleDays && rests >= r.idleDays * DAY_MS ? "idle" : null;
}

/** What `rule` matches whether or not it's on, the longest quiet first. Each
 *  is under one rule only: the first that fits, as it would go. */
export function matching(all: CleanMatch[], rule: CleanRule, r: CleanRules, now: number): CleanMatch[] {
  const every = { merged: true, unchanged: true, idleDays: r.idleDays ?? IDLE_DAYS };
  return all.filter((m) => ruleFor(m, every, now) === rule).sort((a, b) => (a.quiet ?? now) - (b.quiet ?? now));
}

/** What goes once `next` is applied. */
export const going = (all: CleanMatch[], next: CleanRules, now: number): CleanMatch[] => all.filter((m) => ruleFor(m, next, now));

export const sameRules = (a: CleanRules, b: CleanRules): boolean => a.merged === b.merged && a.unchanged === b.unchanged && a.idleDays === b.idleDays;
