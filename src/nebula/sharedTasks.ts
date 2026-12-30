// The rules for a task that's a line of steps, each an agent's or yours, and
// outlives any one thread (S173): only the first unfinished step can be acted
// on. A workspace's plan goes by them (workspacePlan.ts). Pure, so its tests
// run under Node.
import type { AgentStatus } from "./types.ts";

export const owners = {
  work: "Agent does it", check: "Agent checks it", do: "You do it", decide: "You decide",
  provide: "You hand something over", approve: "You approve it", verify: "You check it",
};
export type Owner = keyof typeof owners;
/** `failed` is why its agent says it failed, until it's done or sent again. */
export type Step = { owner: Owner; text: string; done?: boolean; note?: string; thread?: string; failed?: string };
export type SharedTask = {
  id: string;
  project: string;
  title: string;
  steps: Step[];
  later?: boolean;
  /** The turn sent for its steps up to `end`, whose reports carry `token`. */
  run?: { thread: string; token: string; end: number; at: number };
};
/** A step that's yours. */
export const human = (s: Step) => s.owner !== "work" && s.owner !== "check";
/** The first unfinished step, or -1 with all done. */
export const current = (t: SharedTask) => t.steps.findIndex((s) => !s.done);

/** How long after a turn was sent or ended its report may still be coming. */
const REPORT_MS = 30_000;
/** How long a thread may take to begin a turn: its CLI, and a wait for memory. */
const START_MS = 5 * 60_000;

/** Why an agent's step is waiting on you all the same: its thread reported it
 *  failed, asks something, is gone, or never began, stopped or was cut off with the step
 *  still open. Null while it's at work. One that isn't here is only gone once
 *  every machine's threads are in (`landed`), and one reads as cut off while
 *  its machine is away too, so that counts only when it's `reached`. */
export function heldUp(t: SharedTask, thread: { status: AgentStatus; status_changed_at: number; archived: boolean } | null | undefined, now: number, on = { landed: false, reached: true }): string | null {
  const s = t.steps[current(t)];
  if (!s?.thread || human(s) || t.later) return null;
  if (s.failed) return "Its thread reported this step failed";
  // One just started may not be listed yet.
  if (!thread) return on.landed && now - (t.run?.at ?? 0) >= REPORT_MS ? "Its thread is gone with this step open" : null;
  if (thread.archived) return "Its thread was archived with this step open";
  if (thread.status === "needs_feedback") return "Its thread is waiting on you";
  // Away, its status is only the last one known.
  if (!on.reached) return null;
  const since = now - Math.max(t.run?.at ?? 0, thread.status_changed_at);
  if (thread.status === "fresh") return since >= START_MS ? "Its thread hasn't started on this step" : null;
  // The daemon stopped under it: that turn never ends.
  if (thread.status === "disconnected") return since >= REPORT_MS ? "Its thread was cut off with this step open" : null;
  if (thread.status !== "finished" && thread.status !== "terminated") return null;
  if (!t.run) return "Its thread finished. Look it over, then mark the step complete";
  if (since < REPORT_MS) return null;
  return "Its thread stopped without reporting this step";
}

/** The current step done, with what came of it; it ends the turn sent for it. */
export function complete(t: SharedTask, note = ""): SharedTask {
  const i = current(t);
  if (i < 0) return t;
  return { ...t, later: false, run: undefined, steps: t.steps.map((s, n) =>
    n === i ? { ...s, done: true, note: note.trim() || s.note, failed: undefined } : s) };
}

/** Send it back: a step for the change and one to check it go in before
 *  yours, which stays to sign off. */
export function revise(t: SharedTask, feedback: string): SharedTask {
  const i = current(t);
  if (i < 0 || !human(t.steps[i]) || !feedback.trim()) return t;
  const steps = [...t.steps];
  steps.splice(i, 0, { owner: "work", text: feedback.trim() }, { owner: "check", text: "Verify the revision and report results" });
  return { ...t, later: false, steps };
}

/** The prompt for the agent steps from here to your next one, or one that's
 *  done already: a turn never crosses a step of yours. */
export function assignment(t: SharedTask, token: string) {
  const start = current(t);
  if (start < 0 || human(t.steps[start]) || t.run || t.later) throw Error("No agent step is ready.");
  let end = start;
  while (end < t.steps.length && !human(t.steps[end]) && !t.steps[end].done) end++;
  const context = t.steps.slice(0, start).map(s => [s.text, s.note].filter(Boolean).join(" — "));
  const instructions = t.steps.slice(start, end).map((s, n) => `${start + n + 1}. ${s.text}`);
  const prompt = [`Task: ${t.title}`, ...context.map(c => "Completed: " + c),
    "Only do these steps, in order. Stop if blocked or you need a human decision.", ...instructions,
    "Report each step on a line of its own, in exactly one of these two forms:",
    `TASK-${token} <step number> done: <short result>`,
    `TASK-${token} <step number> failed: <why>`,
    "Use done only for a step that fully succeeded. For one that failed or is blocked, use failed and stop there. Nothing else completes a step: no other word, and no mark such as ✅ or ❌ in place of done or failed. Repeat every report line in your final reply."].join("\n");
  return { end, prompt };
}

/** A line in one of the two forms `assignment` asks for. Agents dress a line
 *  up, so Markdown around it is let through: a bullet, bold, backticks, a
 *  ticked box. Any other wording is no report. */
function report(line: string) {
  const [, lead, token, n, word, said = ""] =
    /^((?:\d+[.)]|\[x\]|[^\p{L}\p{N}])*)TASK-([\w-]+)[\s*_`]+(\d+)[\s*_`]+(done|failed)[*_`]*(?::[*_`]*(.*))?$/iu.exec(line.trim()) ?? [];
  if (!word) return null;
  // A mark around the whole line goes from its end too, but not one closing words in it.
  const mark = /(\*\*|__|[*_`])$/.exec(lead)?.[1];
  const text = (mark && said.endsWith(mark) && said.split(mark).length % 2 === 0 ? said.slice(0, -mark.length) : said).trim();
  const ok = word.toLowerCase() === "done";
  // Done needs its result, and nothing before it that may say otherwise: an empty box, a cross, a warning.
  if (ok && (!text || !/^(?:\d+[.)]|\[x\]|[-+*•#>_`✅\s])*$/iu.test(lead))) return null;
  return { token, step: Number(n) - 1, ok, text: text || "No reason given" };
}

/** The task after what its thread said: each step reported done with this
 *  turn's token, in order, and none past the turn's end. One reported failed
 *  stays open and says why, unless a later line has it done. */
export function reported(t: SharedTask, text: string): SharedTask {
  const run = t.run;
  if (!run) return t;
  const said = text.split("\n").map(report).filter(r => r?.token === run.token).map(r => r!);
  // Said more than once, the last word on a step counts.
  const last = new Map(said.map(r => [r.step, r]));
  let next = t;
  for (const { step } of said) {
    const i = current(next);
    if (i < 0 || i >= run.end || human(next.steps[i])) break;
    if (step !== i) continue;
    const { ok, text: result } = last.get(i)!;
    if (ok) {
      next = complete(next, result);
      if (i + 1 < run.end) next.run = run;
    } else if (next.steps[i].failed !== result)
      next = { ...next, steps: next.steps.map((s, n) => n === i ? { ...s, failed: result } : s) };
  }
  return next;
}

/** What the old task board saved: the tasks, and each project's choice of a
 *  last check by you. */
export type Board = { tasks: SharedTask[]; verify: Record<string, boolean> };

/** It as saved. One that can't be read throws, so it's never taken for empty. */
export function parseBoard(raw: string | null): Board {
  if (!raw) return { tasks: [], verify: {} };
  const value: Board = JSON.parse(raw);
  if (!value?.verify || !Array.isArray(value.tasks) || !value.tasks.every(t =>
    typeof t?.title === "string" && Array.isArray(t.steps) && t.steps.length &&
    t.steps.every(s => typeof s?.text === "string" && Object.hasOwn(owners, s.owner))))
    throw Error("Could not read the saved task board. Existing data was left intact.");
  return value;
}
