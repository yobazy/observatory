// New task's run line (components/launch/RunLine.tsx): one sentence under
// the task box saying where and how it will run, "On pc in main with Claude,
// Opus · high, Standard care", each part a button that opens its choices.
// The words and the rows of those menus, kept apart from the app so they
// can be tested under plain Node.
import { CARE_LEVELS, careDefaultLabel, type CareDefault, type CareLevel } from "./care.ts";

export const NEW_WORKTREE = "__new__";
/** Several new worktrees at once, one attempt each (fanout.ts). */
export const FAN_OUT = "__fanout__";

interface Tree {
  id: string;
  branch: string;
  is_main: boolean;
}

export interface WhereRow {
  id: string;
  label: string;
  /** Starts a group: a rule goes above it. */
  separated?: boolean;
}

/** The checkouts a task can start in, as the menu lists them: the main
 *  checkout, then a new worktree (one, or several to compare), then the
 *  worktrees already there. The two everyday picks stay at the top however
 *  many worktrees a project has gathered. */
export function whereRows(worktrees: Tree[]): WhereRow[] {
  const main = worktrees.filter((w) => w.is_main);
  const rest = worktrees.filter((w) => !w.is_main);
  return [
    ...main.map((w) => ({ id: w.id, label: `${w.branch} (main checkout)` })),
    { id: NEW_WORKTREE, label: "A new worktree", separated: main.length > 0 },
    { id: FAN_OUT, label: "Several new worktrees, to compare" },
    ...rest.map((w, i) => ({ id: w.id, label: w.branch, separated: i === 0 })),
  ];
}

/** What the run line says for the checkout picked. */
export function whereWords(where: string, worktrees: Tree[]): string {
  if (where === NEW_WORKTREE) return "a new worktree";
  if (where === FAN_OUT) return "several new worktrees";
  return worktrees.find((w) => w.id === where)?.branch ?? "a new worktree";
}

/** The care level's rows, the unset one named for what it gives here:
 *  "Standard (storefront's default)". */
export function careRows(inherited: { level: CareDefault; from: string }): { id: CareLevel | null; label: string; note: string }[] {
  const whose = inherited.from === "project" ? "the project's default" : "Settings' default";
  return CARE_LEVELS.map((c) => (c.id ? c : { ...c, label: `${careDefaultLabel(inherited.level)} (${whose})` }));
}

/** The care the thread will get, for the run line: "Standard care". */
export function careWords(care: CareLevel | null, inherited: { level: CareDefault }): string {
  return `${careDefaultLabel(care ?? inherited.level)} care`;
}

/** "Start task", "Start 1 attempt", "Start 3 attempts". */
export function startWords(fanning: boolean, attempts: number): string {
  if (!fanning) return "Start task";
  return `Start ${attempts} ${attempts === 1 ? "attempt" : "attempts"}`;
}
