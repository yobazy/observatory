// What a save of the desktop prefs writes: only the keys that changed. The
// file is shared (the phone's Settings write to it, and so may another copy
// of the app), so sending every key would put this window's older values
// back over theirs. Pure, so its tests run under Node; theme.ts sends it.

type Prefs = Record<string, unknown>;

export interface PrefsWrite {
  prefs: Prefs;
  /** Keys to take out of the file. */
  removed: string[];
}

/** Whether two values save as the same JSON: a save rebuilds many records
 *  (prune.ts) without changing them. */
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The write that takes the file from `last` to `next`, by key. `unsaved`
 *  are keys whose last write failed, sent again whether they changed or not.
 *  With `last` null (the file hasn't been read yet) every key goes. */
export function prefsWrite(last: Prefs | null, next: Prefs, unsaved: ReadonlySet<string> = new Set()): PrefsWrite {
  const prefs: Prefs = {};
  const removed: string[] = [];
  for (const key of Object.keys({ ...last, ...next })) {
    if (last && !unsaved.has(key) && same(last[key], next[key])) continue;
    if (next[key] === undefined) removed.push(key);
    else prefs[key] = next[key];
  }
  return { prefs, removed };
}

/** The keys a write touches. */
export const keysOf = (w: PrefsWrite): string[] => [...Object.keys(w.prefs), ...w.removed];

/** How long one failed save's notice stands for the failures right after it:
 *  a slider or a few rows changed while the file can't be written say so once. */
export const NOTICE_GAP_MS = 10_000;

/** What to tell you when a save didn't reach the file, or null when the last
 *  notice (at `lastAt`) still stands. The change shows here meanwhile and
 *  goes again with the next save (`unsaved` above). */
export function saveFailedNotice(error: unknown, lastAt: number, now: number): string | null {
  if (now - lastAt < NOTICE_GAP_MS) return null;
  const why = (error instanceof Error ? error.message : String(error)).trim().replace(/\.$/, "");
  return `Couldn't save that setting${why ? `: ${why}` : ""}. Change it again to retry.`;
}
