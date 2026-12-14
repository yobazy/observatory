// Loading to content, as Apple times it: a skeleton at the content's size
// at once; a spinner only once it has taken 300ms, and then for at least
// 300ms, so it never flickers; then the content crossfades in. Pure, so the
// times are passed in (Loaded.tsx keeps the clock).

/** A wait shorter than this shows no spinner. */
export const SPINNER_AFTER_MS = 300;
/** A spinner once shown stays at least this long. */
export const SPINNER_MIN_MS = 300;

export type LoadPhase = "skeleton" | "spinner" | "content";

/** What shows `now`, for a load that began at `start` and finished at
 *  `done` (null while it's still going). */
export function loadPhase(start: number, now: number, done: number | null): LoadPhase {
  const spinnerAt = start + SPINNER_AFTER_MS;
  if (done === null) return now < spinnerAt ? "skeleton" : "spinner";
  if (done < spinnerAt) return "content";
  return now < Math.max(done, spinnerAt + SPINNER_MIN_MS) ? "spinner" : "content";
}

/** When what shows next changes, if it will without the load changing:
 *  for a timer. */
export function nextPhaseAt(start: number, now: number, done: number | null): number | null {
  const spinnerAt = start + SPINNER_AFTER_MS;
  if (done === null) return now < spinnerAt ? spinnerAt : null;
  const end = Math.max(done, spinnerAt + SPINNER_MIN_MS);
  return done >= spinnerAt && now < end ? end : null;
}
