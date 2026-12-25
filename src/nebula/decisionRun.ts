// The run of answers you're on in Decisions: how many you've given one after
// another, and which. Read off what's kept for Resolved (resolvedDecisions.ts),
// so it's the same after a restart, and counts the ones answered in a thread.
import type { Resolved } from "./resolvedDecisions.ts";

/** This long without an answer, and the next one starts a new run. */
export const RUN_GAP_MS = 20 * 60_000;

/** The answers of the run you're on, oldest first; none once it's over. */
export function runOf(answers: readonly Resolved[], now: number): Resolved[] {
  const run: Resolved[] = [];
  let next = now;
  for (const r of [...answers].sort((a, b) => b.at - a.at)) {
    if (next - r.at > RUN_GAP_MS) break;
    run.unshift(r);
    next = r.at;
  }
  return run;
}

/** "You answered 12 in 18 minutes", for the page with nothing left. */
export function runWords(run: readonly Resolved[]): string {
  if (!run.length) return "";
  const minutes = Math.round((run[run.length - 1].at - run[0].at) / 60_000);
  return `You answered ${run.length}${minutes > 0 ? ` in ${minutes} ${minutes === 1 ? "minute" : "minutes"}` : ""}`;
}

/** How many of them went to each, most first. */
export function runBy<K>(run: readonly Resolved[], of: (r: Resolved) => K | undefined): [K, number][] {
  const n = new Map<K, number>();
  for (const r of run) {
    const k = of(r);
    if (k !== undefined) n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]);
}
