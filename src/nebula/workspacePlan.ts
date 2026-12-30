// A workspace's plan as a bigger task (S207): the task board's rules (S173,
// sharedTasks.ts) on its steps, each an agent's or yours. Only the first open
// step can be acted on, and a turn sent for an agent's steps stops at the
// next one of yours. Pure, so its tests run under Node; workspaceRun.ts sends
// the turns and reads what comes back.
import { assignment, complete, human, reported, revise, type Owner, type SharedTask, type Step } from "./sharedTasks.ts";
import { cleanNote, cleanStep, joined, newId, withPlan, type PlanRun, type PlanStep, type Workspace } from "./workspaces.ts";

export const ownerOf = (s: PlanStep): Owner => s.owner ?? "do";
export const yours = (s: PlanStep) => human({ owner: ownerOf(s), text: "" });
/** Whether an agent has a part in it. A plan that's all yours is a plain
 *  list: it doesn't say on each line that it's your turn. */
export const isShared = (w: Pick<Workspace, "plan">) => w.plan.some((s) => !yours(s));

const steps = (w: Workspace): Step[] => w.plan.map((s) => ({ ...s, owner: ownerOf(s) }));

/** It as the board's rules read it. */
export function asTask(w: Workspace): SharedTask {
  const { run } = w;
  return {
    id: w.id,
    project: w.repo,
    title: w.goal ? `${w.name}. The goal: ${w.goal}` : w.name,
    steps: steps(w),
    ...(run && { run: { thread: run.thread, token: run.token, at: run.at, end: run.from + run.ids.length } }),
  };
}

/** The step it's at, or undefined with all of them done. */
export const currentStep = (w: Pick<Workspace, "plan">): PlanStep | undefined => w.plan.find((s) => !s.done);

/** The list as it was when nothing in it changed, so nothing is saved. */
const change = (list: Workspace[], id: string, at: number, f: (w: Workspace) => Workspace): Workspace[] => {
  const was = list.find((w) => w.id === id);
  const next = was && f(was);
  return !next || next === was ? list : list.map((w) => (w === was ? { ...next, at } : w));
};

// ---- an agent's steps ----

export interface Job {
  prompt: string;
  run: Omit<PlanRun, "thread" | "at">;
}

/** What to send for the agent's steps from here to your next one. Throws
 *  when the step it's at isn't an agent's to start. */
export function jobFor(w: Workspace, token: string): Job {
  const { end, prompt } = assignment(asTask(w), token);
  const from = w.plan.findIndex((s) => !s.done);
  return { prompt, run: { token, from, ids: w.plan.slice(from, end).map((s) => s.id) } };
}

/** With a job on its way in `thread`, which is in the workspace from now on;
 *  and it's going, so it's in Active. */
export const sent = (list: Workspace[], id: string, job: Job, thread: string, at: number) =>
  change(joined(list, id, [thread], at), id, at, (w) => ({
    ...w,
    plan: w.plan.map(({ failed, ...s }) => (job.run.ids.includes(s.id) && !s.done ? { ...s, thread } : { ...s, ...(failed && { failed }) })),
    run: { ...job.run, thread, at },
    active: w.active ?? at,
  }));

/** The turn isn't followed any more: its open steps can be sent again. */
export const letBe = (list: Workspace[], id: string, at: number) =>
  change(list, id, at, ({ run, ...w }) => (run ? { ...w, plan: w.plan.map(({ thread, failed, ...s }) => (s.done || !run.ids.includes(s.id) ? { ...s, ...(thread && { thread }), ...(failed && { failed }) } : s)) } : w));

/** The plan after what its thread said. Only the step it's at is ticked, and
 *  then the next: with a step before it open again, a report waits. */
export function tookReports(list: Workspace[], id: string, text: string, at: number): Workspace[] {
  return change(list, id, at, (w) => {
    const { run } = w;
    if (!run) return w;
    // Numbered as the prompt had them, whatever was added or removed since.
    const gone: Step = { owner: "work", text: "", done: true };
    const asSent = [...Array<Step>(run.from).fill(gone), ...run.ids.map((x) => steps(w).find((s) => (s as PlanStep).id === x) ?? gone)];
    const after = reported({ ...asTask(w), steps: asSent }, text).steps.slice(run.from);
    let plan = w.plan;
    for (const [i, x] of run.ids.entries()) {
      const was = plan.find((s) => s.id === x);
      if (!was || was.done) continue;
      const { done, note, failed } = after[i];
      if (currentStep({ plan })?.id !== x || (!done && failed === was.failed)) break;
      const { failed: _, ...rest } = was;
      const now: PlanStep = done ? { ...rest, done: true, ...(note && { note: cleanNote(note) }) } : { ...rest, failed: cleanNote(failed ?? "") };
      plan = plan.map((s) => (s === was ? now : s));
      if (!done) break;
    }
    return plan === w.plan ? w : withPlan(w, plan);
  });
}

// ---- yours ----

/** The plan the rules came back with, with ids for the steps they put in. */
function planOf(w: Workspace, t: SharedTask, at: number): PlanStep[] {
  const ids = w.plan.map((s) => s.id);
  return t.steps.map((s) => {
    const { id = newId("s", at, ids), failed, note, owner, ...rest } = s as Step & { id?: string };
    ids.push(id);
    return { id, ...rest, ...(owner !== "do" && { owner }), ...(note && { note }), ...(failed && { failed }) };
  });
}

/** Your step done, with what you decided or found. */
export const stepAnswered = (list: Workspace[], id: string, step: string, note: string, at: number) =>
  change(list, id, at, (w) => (currentStep(w)?.id === step ? withPlan(w, planOf(w, complete(asTask(w), cleanNote(note)), at)) : w));

/** Sent back: steps for the change, and to check it, go in before yours. */
export const changesAsked = (list: Workspace[], id: string, step: string, feedback: string, at: number) =>
  change(list, id, at, (w) => {
    const said = cleanStep(feedback);
    return said && !w.run && currentStep(w)?.id === step ? withPlan(w, planOf(w, revise(asTask(w), said), at)) : w;
  });

// ---- whose turn it is ----

export interface Turn {
  step: PlanStep;
  /** It waits on you: a step of yours, or an agent's that's held up. */
  you: boolean;
  /** On the step: "You: answer it". */
  word: string;
}

/** Whether a thread has the step: one it was sent to, or one that was only
 *  linked to it on the old task board, which reports nothing. */
const atWork = (w: Workspace, s: PlanStep) => !!w.run || !!s.thread;

const YOURS: Record<string, string> = { do: "Your turn", decide: "You: decide", provide: "You: hand it over", approve: "You: approve it", verify: "You: check it" };

/** Whose turn it is. `held` is why an agent's step waits on you (heldUp()),
 *  and `asks` that its thread put a question to you. */
export function turnOf(w: Workspace, held: string | null, asks: boolean): Turn | null {
  const step = currentStep(w);
  if (!step) return null;
  if (yours(step)) return { step, you: true, word: YOURS[ownerOf(step)] };
  if (held) return { step, you: true, word: step.failed ? "You: it failed" : asks ? "You: answer it" : "You: look at it" };
  return { step, you: false, word: atWork(w, step) ? "Agent: working" : "Agent: ready to send" };
}

/** A step further on, or done: whose, and when. */
export function laterWord(w: Pick<Workspace, "plan">, s: PlanStep): string {
  const who = yours(s) ? "You" : "Agent";
  if (s.done) return who;
  const open = w.plan.filter((x) => !x.done);
  return s.id === open[1]?.id ? `${who}, next` : s.id === open.at(-1)?.id ? `${who}, at the end` : who;
}

/** Where it stands in a line: whose turn, then the step. */
export function nextLine(w: Workspace, turn: Turn | null): { who: string; you: boolean; text: string } | null {
  if (!turn) return null;
  const { step, you } = turn;
  if (!isShared(w)) return { who: "Next", you: false, text: step.text };
  return { who: you ? "Your turn" : atWork(w, step) ? "Agent working" : "Ready to send", you, text: step.text };
}
