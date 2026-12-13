// How much care a thread gets before it counts as done: the desktop app's
// own, kept in the desktop prefs by agent id (the daemon, and so the TUI,
// knows none of it). Careful always gets the check before "done" (review.ts)
// and is asked to keep its PRs draft until that passes; Quick never gets the
// check; a thread with neither takes its project's default, then the app's
// (effectiveCare), and Standard follows the `reviewOn` setting. Pure, so its
// tests run under Node.

export type CareLevel = "quick" | "careful";

export const CARE_LEVELS: { id: CareLevel | null; label: string; note: string }[] = [
  { id: "quick", label: "Quick", note: "No check before done, even with the check on." },
  { id: null, label: "Default", note: "Follows the project's default, else the one in Settings." },
  { id: "careful", label: "Careful", note: "Always checked before done, and PRs stay draft until the check passes." },
];

export interface CarePrefs {
  /** By agent id; a thread with none is Default. */
  careLevels?: Record<string, CareLevel>;
}

/** A thread's level, or undefined for Default (and for one this build
 *  doesn't know, from a hand-edited prefs file). */
export function careOf(prefs: CarePrefs, agentId: string): CareLevel | undefined {
  const c = prefs.careLevels?.[agentId];
  return c === "quick" || c === "careful" ? c : undefined;
}

export function careLabel(c: string | undefined | null): string {
  return CARE_LEVELS.find((x) => x.id === (c ?? null))?.label ?? "Default";
}

/** The prefs with a thread's level set, or cleared back to Default. */
export function withCare<P extends CarePrefs>(prefs: P, agentId: string, care: CareLevel | null): P {
  const careLevels = { ...prefs.careLevels };
  if (care) careLevels[agentId] = care;
  else delete careLevels[agentId];
  return { ...prefs, careLevels };
}

/** A default level, for a project or the whole app: Standard is what a
 *  thread with no level of its own had before defaults: checked when the
 *  check before done is on. */
export type CareDefault = CareLevel | "standard";

export const CARE_DEFAULTS: { id: CareDefault; label: string; note: string }[] = [
  { id: "quick", label: "Quick", note: "No check before done, even with the check on." },
  { id: "standard", label: "Standard", note: "Checked before done when Check before done is on." },
  { id: "careful", label: "Careful", note: "Always checked before done, and PRs stay draft until the check passes." },
];

/** A stored default as one this build knows, else undefined (not set). */
export const careDefaultOf = (x: unknown): CareDefault | undefined =>
  x === "quick" || x === "standard" || x === "careful" ? x : undefined;

export const careDefaultLabel = (c: CareDefault) => CARE_DEFAULTS.find((x) => x.id === c)!.label;

/** Where a thread's level comes from: its own, its project's, or the app's. */
export type CareSource = "thread" | "project" | "global";

/** The level a thread gets: its own Quick or Careful first, then its
 *  project's default, then the app's (Standard when neither is set). Every
 *  place the app reads a thread's care goes through this. */
export function effectiveCare(
  thread: CareLevel | undefined,
  project: CareDefault | undefined,
  global: CareDefault | undefined,
): { level: CareDefault; from: CareSource } {
  if (thread) return { level: thread, from: "thread" };
  if (project) return { level: project, from: "project" };
  return { level: global ?? "standard", from: "global" };
}

/** Whether a Careful thread is checked even in a project whose checks are
 *  off: when the thread or its project picked Careful, not when it only
 *  follows the app's default, so a default can't undo a project's switch. */
export function checkedEvenWhenOff(care: { level: CareDefault; from: CareSource }): boolean {
  return care.level === "careful" && care.from !== "global";
}

/** Whether a thread is checked whatever its project's card says, as Careful
 *  promises: with no check commands the reviewer still reads it, and with the
 *  project's checks off it's still checked, unless it's only Careful by the
 *  app's default (checkedEvenWhenOff). False there, so nothing tells such a
 *  thread a reviewer is coming. */
export function carefulChecked(care: { level: CareDefault; from: CareSource }, checksOff: boolean): boolean {
  return care.level === "careful" && (!checksOff || checkedEvenWhenOff(care));
}

/** Whether a thread's finished turns get the check before "done": its
 *  level (effectiveCare), with Standard (or none) following the setting. */
export function reviewWanted(reviewOn: boolean | undefined, care: CareDefault | undefined): boolean {
  return care === "careful" || (care !== "quick" && reviewOn === true);
}

/** What a Careful task's first prompt ends with. */
export const CAREFUL_LINE =
  "This task is marked Careful: a reviewer checks your work when you finish. If you open a pull request, open it as a draft, and leave it draft until the review passes.";

/** `prompt` with the line its level adds, if any. */
export function withCareLine(prompt: string, care: CareDefault | null | undefined): string {
  return care === "careful" && prompt.trim() ? `${prompt.trimEnd()}\n\n${CAREFUL_LINE}` : prompt;
}
