// What you ticked off a thread's Needs you list (needsList.ts), by thread and
// session, as a session numbers its replies from 0 again. Kept over a restart.
import { onOtherWindow } from "./ownStorage.ts";

const KEY = "observatory.needs.ticked";
const MOST_THREADS = 60;

type All = Record<string, string[]>;
let all: All | null = null;
// Ticked in another window (a thread's own): read it again.
onOtherWindow(KEY, () => (all = null));
const load = (): All => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return Object.fromEntries(Object.entries(raw && typeof raw === "object" ? raw : {}).filter((e): e is [string, string[]] => Array.isArray(e[1])));
  } catch {
    return {};
  }
};

export const tickedIn = (thread: string): ReadonlySet<string> => new Set((all ??= load())[thread] ?? []);

/** Tick these off, or put them back on the list (`back`). */
export function tick(thread: string, ids: readonly string[], back = false) {
  const { [thread]: was = [], ...rest } = (all ??= load());
  // The latest thread last, so the oldest go first.
  all = Object.fromEntries([...Object.entries(rest), [thread, [...was.filter((x) => !ids.includes(x)), ...(back ? [] : ids)]]].slice(-MOST_THREADS)) as All;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Without storage they stay ticked until the app quits.
  }
}
