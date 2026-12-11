// What a task's new session or follow-up is sent (buildStartingPrompt()),
// split out of batch.ts, which launches it. Value imports name their .ts
// files: the tests load this module in Node.
import type { PlanTask } from "./router.ts";
import type { AgentKind } from "./types";
import { canReport, WORKER_RULES } from "./workerReport.ts";
import { NEEDS_YOU_REASONS } from "./needsYouWhy.ts";

export const PLAN_POSTFIX =
  "Before you change anything: investigate, then reply with a short numbered plan and stop there. Wait for my approval before going further, and don't edit any files yet.";

export interface PromptTask {
  text: string;
  target: PlanTask["target"];
  context: string[];
  skill?: string;
  planCheckpoint: boolean;
  /** A lead started it: it ends with a DONE report (workerReport.ts). */
  report?: boolean;
}

/** What a task's session is sent: the task (through its skill when it has
 *  one), the items' detail lines, Home's scheduling instruction for Home and
 *  `you` tasks, the rule on saying why each Needs you item needs me when
 *  `rules` (a new session on words the app or a lead wrote), the line on
 *  asking a lead first when one is running (leadAsk.ts), and the
 *  plan-and-stop postfix last when the task stops for approval. Claude runs a skill as `/<skill>`; other harnesses are told it
 *  by name. */
export function buildStartingPrompt(
  task: PromptTask,
  opts: { kind: AgentKind | string; schedulingInstruction?: string; askLine?: string | null; rules?: boolean },
): string {
  const text = task.text.trim();
  let body =
    task.target === "you"
      ? `This is something I'll do myself. Find a time for it and put it on my schedule: ${text}`
      : text;
  if (task.skill) {
    body = opts.kind === "claude" ? `/${task.skill} ${body}` : `Use the ${task.skill} skill for this.\n\n${body}`;
  }
  const parts = [body];
  const details = task.context.map((c) => c.trim()).filter(Boolean);
  if (details.length) parts.push(["Details:", ...details.map((c) => `- ${c}`)].join("\n"));
  const instruction = opts.schedulingInstruction?.trim();
  if (instruction && task.target !== "project") parts.push(`How I schedule things: ${instruction}`);
  if (opts.rules && !text.includes(NEEDS_YOU_REASONS)) parts.push(NEEDS_YOU_REASONS);
  if (opts.askLine) parts.push(opts.askLine);
  if (task.report && canReport(opts.kind)) parts.push(WORKER_RULES);
  if (task.planCheckpoint) parts.push(PLAN_POSTFIX);
  return parts.join("\n\n");
}
