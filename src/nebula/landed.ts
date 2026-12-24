// Whether every machine's threads are in, so one that isn't listed is gone.
// `loaded` is this Mac's own list alone: until another machine's lands (it's
// asleep, or still connecting), its threads are only not here yet, and what's
// kept for them (queued prompts, reminders, layouts, the open thread) stays.
import { IS_HAND, IS_WEB } from "../web/platform.ts";
import { machineList } from "./machines.ts";
import type { State } from "./store";

let prefsIn = false;
/** The prefs, which name the machines, have been read. */
export function notePrefsIn() {
  prefsIn = true;
  // After the store has them, which is next.
  for (const f of asked.splice(0)) queueMicrotask(f);
}

const asked: (() => void)[] = [];
/** Run `f` once they're in: before, they'd say every setting is at its
 *  default and no other machine is there. */
export function whenPrefsIn(f: () => void) {
  if (prefsIn) f();
  else asked.push(f);
}

/** Whether the machine project `projectId` is on has its threads in: that
 *  one alone, when the project is listed, else every one that could have it. */
export function projectLanded(s: Pick<State, "loaded" | "prefs" | "hubs" | "projects" | "machineOf">, projectId: string): boolean {
  if (!s.projects[projectId]) return allLanded(s);
  const machine = s.machineOf[projectId];
  return machine ? !!s.hubs[machine]?.loaded : s.loaded;
}

export function allLanded(s: Pick<State, "loaded" | "prefs" | "hubs">): boolean {
  if (!s.loaded) return false;
  // A web page is one machine's own, and so is a serve's copy.
  if (IS_WEB || IS_HAND) return true;
  return prefsIn && Object.values(s.hubs).every((h) => h.loaded) && machineList(s.prefs).every((m) => m.name in s.hubs);
}
