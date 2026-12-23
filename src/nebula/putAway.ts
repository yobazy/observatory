// Earlier decisions you put away (OpenDecisions.tsx), by thread and session:
// a session numbers its replies from 0 again. Kept over a restart, so a
// lead's row in the sidebar doesn't count them again.
import { onOtherWindow } from "./ownStorage.ts";

const KEY = "observatory.decisions.putAway";
const MOST_THREADS = 60;

type All = Record<string, number[]>;
let all: All | null = null;
// Put away in another window (a thread's own): read it again.
onOtherWindow(KEY, () => (all = null));
const load = (): All => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return Object.fromEntries(Object.entries(raw && typeof raw === "object" ? raw : {}).filter((e): e is [string, number[]] => Array.isArray(e[1])));
  } catch {
    return {};
  }
};

export const putAwayIn = (thread: string): ReadonlySet<number> => new Set((all ??= load())[thread] ?? []);

/** Put reply `n`'s decisions away, or take them out again (`back`). */
export function putAway(thread: string, n: number, back = false) {
  const { [thread]: was = [], ...rest } = (all ??= load());
  // The latest thread last, so the oldest go first.
  all = Object.fromEntries([...Object.entries(rest), [thread, [...was.filter((x) => x !== n), ...(back ? [] : [n])]]].slice(-MOST_THREADS)) as All;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Without storage they stay away until the app quits.
  }
}
