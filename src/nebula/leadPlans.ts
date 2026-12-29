// A bigger task, or a step for one, that a lead suggests (S207): an ask of its
// own kind, beside its asks to merge or archive (leadActions.ts), so it's read
// from the reply once, shared with every copy of the app and answered once.
// The ask is the draft: nothing is in a workspace until you add it. Pure, so
// its tests run under Node; leadPlanRunner.ts adds it.
import { LINE_PREFIX } from "./lead.ts";
import type { Owner } from "./sharedTasks.ts";
import { cleanName, cleanStep, made, setActive, withPlan, type Place, type PlanStep, type Workspace } from "./workspaces.ts";
import { currentStep, yours } from "./workspacePlan.ts";

export interface DraftStep {
  owner: Owner;
  text: string;
}
export type PlanAsk =
  | { kind: "plan"; plan: "task"; name: string; goal: string; steps: DraftStep[] }
  | { kind: "plan"; plan: "step"; task: string; step: DraftStep; before?: string; why?: string; /** The workspace that name was when it was asked. */ id?: string };

// ---- reading the line ----

const MOST_STEPS = 30;
const OWNERS: Record<string, Owner> = { agent: "work", "agent checks": "check", you: "do", "you decide": "decide", "you check": "verify" };
const HEAD = /^ASK (task|step) ([^:|]*[^:|\s]): (\S.*)$/;

export const PLAN_FORMS = {
  task: "ASK task <name>: <goal> | agent: <step> | you: <step>",
  step: "ASK step <its name>: agent: <step> | before: <a later step> | why: <why>",
};

function stepOf(part: string): DraftStep | null {
  const m = part.match(/^([A-Za-z ]+?): (\S.*)$/);
  const owner = m && Object.hasOwn(OWNERS, m[1].toLowerCase()) ? OWNERS[m[1].toLowerCase()] : null;
  const text = m ? cleanStep(m[2]) : "";
  return owner && text ? { owner, text } : null;
}

/** A line suggesting a bigger task or a step, or null. */
export function readPlanAsk(line: string): PlanAsk | null {
  const m = line.match(HEAD);
  const name = m ? cleanName(m[2]) : "";
  if (!m || !name) return null;
  const [first, ...rest] = m[3].split(/\s+\|\s+/);
  if (m[1] === "task") {
    const steps = rest.map(stepOf);
    const goal = cleanStep(first);
    return goal && !stepOf(first) && steps.length && steps.length <= MOST_STEPS && steps.every((s) => s !== null) ? { kind: "plan", plan: "task", name, goal, steps } : null;
  }
  const step = stepOf(first);
  const more: { before?: string; why?: string } = {};
  for (const part of rest) {
    const w = part.match(/^(before|why): (\S.*)$/i);
    if (!w) return null;
    more[w[1].toLowerCase() as "before" | "why"] = cleanStep(w[2]);
  }
  return step && { kind: "plan", plan: "step", task: name, step, ...more };
}

/** How a line meant as one should have been written, or null for plain words. */
export function meantPlan(line: string): string | null {
  const m = line.match(/^ASK (task|step) [^:]+:/);
  return m && !readPlanAsk(line) ? `write it as ${PLAN_FORMS[m[1] as "task" | "step"]}` : null;
}

/** The ask as its line names it. Reworded, it's another. */
export const planName = (a: PlanAsk) => (a.plan === "task" ? `ASK task ${a.name}` : `ASK step ${a.task}: ${a.step.text.slice(0, 120)}`);

// ---- deciding ----

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const called = (name: string, list: readonly Workspace[]) => list.find((w) => same(w.name, name));

/** Why a suggestion isn't put to you, or null. `list`: the workspaces of the
 *  lead's project, or null where they aren't known. */
export function planRefusal(a: PlanAsk, list: readonly Workspace[] | null): string | null {
  if (!list) return null;
  const w = called(a.plan === "task" ? a.name : a.task, list);
  if (a.plan === "task") return w ? `there's already a "${w.name}"; suggest a step for it with ASK step` : null;
  if (!w) return `there's no bigger task called "${a.task}"${list.length ? `; there's ${list.map((x) => `"${x.name}"`).join(", ")}` : ""}`;
  return w.plan.some((s) => !s.done && same(s.text, a.step.text)) ? "that step is in its plan already" : null;
}

/** It as it's kept: with the workspace it's for, so a rename doesn't lose it. */
export function placedAsk(a: PlanAsk, list: readonly Workspace[] | null): PlanAsk {
  const id = a.plan === "step" && list ? called(a.task, list)?.id : undefined;
  return id ? { ...a, id } as PlanAsk : a;
}

/** The workspace a suggested step is for, by its own list. */
export const stepsFor = (a: PlanAsk, list: readonly Workspace[]): Workspace | undefined =>
  a.plan === "step" ? (list.find((w) => w.id === a.id) ?? called(a.task, list)) : undefined;

// ---- adding it ----

/** An id made from the ask's key, so added twice (two windows, or a try that
 *  seemed to fail) it's there once. */
export function idFrom(key: string): string {
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ key.charCodeAt(i), 0x5bd1e995) >>> 0;
  }
  return `p${a.toString(36)}${b.toString(36)}`;
}

const planned = (s: DraftStep, id: string): PlanStep => ({ id, text: cleanStep(s.text), ...(s.owner !== "do" && { owner: s.owner }) });

/** Whether it has been added, by its key. */
export const isAdded = (key: string, list: readonly Workspace[]) => list.some((w) => w.id === idFrom(key) || w.plan.some((s) => s.id === idFrom(key)));

/** The workspaces with a suggestion added, as you left it; a bigger task is
 *  going from then on. The list as it was when it's there already, or the
 *  workspace its step is for has gone. */
export function addPlan(list: Workspace[], a: PlanAsk, key: string, place: Place, at: number): Workspace[] {
  if (isAdded(key, list)) return list;
  const id = idFrom(key);
  if (a.plan === "task") {
    const steps = a.steps.filter((s) => cleanStep(s.text)).map((s, i) => planned(s, `${id}-${i}`));
    if (!cleanName(a.name)) return list;
    const next = made(list, { ...place, id, name: a.name, threads: [], at }).map((w) => (w.id === id ? { ...w, plan: steps, ...(cleanStep(a.goal) && { goal: cleanStep(a.goal) }) } : w));
    return setActive(next, id, at);
  }
  const w = stepsFor(a, list);
  if (!w || !cleanStep(a.step.text)) return list;
  const { before } = a;
  const by = before ? w.plan.findIndex((s) => !s.done && same(s.text, before)) : -1;
  // Never in the middle of the steps a thread is on: it would stop there.
  const under = w.run ? w.plan.reduce((last, s, i) => (!s.done && w.run!.ids.includes(s.id) ? i + 1 : last), 0) : 0;
  const to = Math.max(by < 0 ? w.plan.length : by, under);
  const plan = [...w.plan.slice(0, to), planned(a.step, id), ...w.plan.slice(to)];
  return list.map((x) => (x === w ? { ...withPlan(w, plan), at } : x));
}

/** What the lead hears of your answer. */
export function planAnswer(a: PlanAsk, yes: boolean, changed: boolean): string {
  const what = a.plan === "task" ? `bigger task "${a.name}"` : `step for "${a.task}": ${a.step.text}`;
  return `${LINE_PREFIX}the user ${yes ? "added" : "said no to"} your ${what} (your ASK)${changed ? ", with changes" : ""}`;
}

// ---- where they stand ----

const PER = 700;
const TASKS_LINE = `${LINE_PREFIX}bigger tasks: `;

/** Where a project's bigger tasks stand, for its lead: a line, told again
 *  when it changes (leadBook.ts holdRoster). */
export function tasksLine(list: readonly Workspace[]): string {
  const told = list.filter((w) => w.plan.length).map((w) => {
    const now = currentStep(w);
    const steps = w.plan.filter((s) => !s.done).map((s) => {
      const who = yours(s) ? "the user" : "agent";
      const how = s !== now ? "" : s.failed ? `, now, failed: ${s.failed}` : !yours(s) && !w.run ? ", now, not sent yet" : ", now";
      return `${s.text} [${who}${how}]`;
    });
    const all = `"${w.name}"${w.goal ? ` (goal: ${w.goal})` : ""}: ${w.plan.length - steps.length} of ${w.plan.length} done${steps.length ? `; left: ${steps.join("; ")}` : ""}`;
    return all.length > PER ? `${all.slice(0, PER - 1)}…` : all;
  });
  return `${TASKS_LINE}${told.join(" · ") || "none"}`;
}
export const NO_TASKS = `${TASKS_LINE}none`;
