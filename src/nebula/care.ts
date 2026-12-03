// How much care a thread gets before it counts as done: the desktop app's
// own, kept in the desktop prefs by agent id (the daemon, and so the TUI,
// knows none of it). Careful always gets the check before "done" (review.ts)
// and is asked to keep its PRs draft until that passes; Quick never gets the
// check; a thread with neither follows the `reviewOn` setting. Pure, so its
// tests run under Node.

export type CareLevel = "quick" | "careful";

export const CARE_LEVELS: { id: CareLevel | null; label: string; note: string }[] = [
  { id: "quick", label: "Quick", note: "No check before done, even with the check on." },
  { id: null, label: "Default", note: "The check before done runs when it's on in Settings." },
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

/** Whether a thread's finished turns get the check before "done": its own
 *  level first, then the setting. */
export function reviewWanted(reviewOn: boolean | undefined, care: CareLevel | undefined): boolean {
  return care === "careful" || (care !== "quick" && reviewOn === true);
}

/** What a Careful task's first prompt ends with. */
export const CAREFUL_LINE =
  "This task is marked Careful: a reviewer checks your work when you finish. If you open a pull request, open it as a draft, and leave it draft until the review passes.";

/** `prompt` with the line its level adds, if any. */
export function withCareLine(prompt: string, care: CareLevel | null | undefined): string {
  return care === "careful" && prompt.trim() ? `${prompt.trimEnd()}\n\n${CAREFUL_LINE}` : prompt;
}
