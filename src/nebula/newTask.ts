// A task queued on its own rather than from a Dispatch plan (batch.ts's
// queueNewTask): from New task when its machine has no room, a lead's START, or
// a marked moment.
import type { Origin } from "./lineage";
import type { Picked } from "./startModel";
import type { AgentKind, AgentPreset } from "./types";

/** Tasks started from marked moments (moments.ts). Two at once, so marking
 *  ten things doesn't start ten sessions, and one waiting on you doesn't
 *  hold up the rest. */
export const MOMENTS_LANE = "moments";
export const MOMENTS_CAP = 2;

/** What the New task box queues when there's no room: the task as typed,
 *  in the checkout picked (or a new worktree on the branch named). */
export interface NewTask {
  text: string;
  projectId: string;
  /** An existing checkout; none is a new worktree on `branch`. */
  worktreeId?: string | null;
  branch?: string;
  kind?: AgentKind;
  /** The model and effort picked for it, over Settings' (startModel.ts). */
  launch?: Picked;
  /** Custom harness preset (e.g. Gemini via Antigravity CLI). */
  preset?: AgentPreset;
  /** A lead's START: the task ends with a DONE report. */
  report?: boolean;
  /** Who it's started for (lineage.ts); unset is you. */
  origin?: Origin;
  /** A lane of its own to wait in (MOMENTS_LANE); unset is its project's. */
  lane?: string;
  /** The idea it was started from: it's linked to the thread once that starts. */
  ideaId?: string;
  /** The workspace its thread joins once that starts (workspaceStarts.ts). */
  workspaceId?: string;
}

/** What a queued task keeps of these as they are, those that are set. */
export const kept = (t: NewTask): Pick<NewTask, "kind" | "launch" | "preset" | "report" | "origin" | "ideaId" | "workspaceId"> => ({
  ...(t.kind ? { kind: t.kind } : {}),
  ...(t.launch ? { launch: t.launch } : {}),
  ...(t.preset ? { preset: t.preset } : {}),
  ...(t.report ? { report: true } : {}),
  ...(t.origin ? { origin: t.origin } : {}),
  ...(t.ideaId ? { ideaId: t.ideaId } : {}),
  ...(t.workspaceId ? { workspaceId: t.workspaceId } : {}),
});
