// New task's Start, step by step: the machine it runs on reached, then
// Settings › Agents and the project's branches read from it when the form
// hadn't had them (each read given READ_MS, never a default in its place),
// a new worktree when asked for one, then the agent or the terminal. A failure
// says which step failed; a worktree made before it is handed back, so the
// form picks it as the checkout and a retry doesn't make another. The
// machine and the daemon come in as `deps`, so the tests run it under Node.
import type { AgentKind, EntityId } from "@shared/nebula/types";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import type { Picked } from "@shared/nebula/startModel";
import { NoAnswer } from "@shared/hub/socket";
import { createAgentBody, createTerminalBody } from "./newTask";
import { taskStarted, track } from "@/metrics/track";

type Settings = Record<string, unknown>;

/** What's asked for, made from Settings › Agents and the branches taken. */
export interface StartWhat {
  /** The project's id on that machine. */
  project: string;
  /** An existing checkout, or a new worktree on `branch` from `base`. */
  where: { worktree: string } | { branch: string; base: string | null };
  /** `picked`: a model and effort for this thread; else Settings'. */
  run: { kind: AgentKind; picked?: Picked } | "terminal";
  prompt: string;
}

export interface StartPlan {
  hostId: string;
  hostName: string;
  /** Settings › Agents, null when they hadn't come in: read once it's reached. */
  settings: Settings | null;
  /** The project's local branches, for a new worktree's free name; null
   *  when they hadn't come in (read from `repo` then), [] for a checkout. */
  branches: string[] | null;
  repo: string;
  /** The requests' fields, from those. */
  what(settings: Settings, branches: string[]): StartWhat;
}

/** How long a read from the machine may take before Start says so: a dead
 *  socket is only noticed by its ping, up to half a minute later. */
export const READ_MS = 8_000;

export interface StartDeps {
  /** Wait for that machine, with its daemon's world in. */
  whenReady(hostId: string): Promise<void>;
  /** A read from it: read_settings, local_branches. */
  read<T>(cmd: string, args: Record<string, unknown>): Promise<T>;
  /** A phone newWorktree: CreateWorktree, then its row. Resolves with its id. */
  newWorktree(project: string, branch: string, base: string | null): Promise<string>;
  request(variant: string, body: Record<string, unknown>): Promise<EntityId | null>;
  /** The names the checkout's threads have, for the next `agent-N`. */
  namesIn(worktree: string): string[];
}

export type Started = { thread: string; name: string; worktree: string; run: AgentKind } | { terminal: string; worktree: string; run: "terminal" };

export class StartError extends Error {
  constructor(
    message: string,
    readonly step: "reach" | "settings" | "branches" | "worktree" | "agent" | "terminal",
    /** A worktree made on the way: pick it for the retry. */
    readonly worktree: string | null,
    /** The connection went before it said: the thread may be there. */
    readonly maybe = false,
    /** It went before the agent was asked for: nothing can be running. */
    readonly dropped = false,
  ) {
    super(message);
  }
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `p`, or a failure once `ms` have gone by without it. */
function inTime<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** Start, noted for the metrics (S79): how it went, the step a failure
 *  stopped at, and the thread, so its coming on screen is timed. */
export async function startTask(plan: StartPlan, deps: StartDeps): Promise<Started> {
  // Known once Settings › Agents are: what was picked, else the default.
  let kind: string | undefined;
  let fresh = false;
  try {
    const started = await start(plan, deps, (what) => {
      kind = what.run === "terminal" ? "terminal" : what.run.kind;
      fresh = "branch" in what.where;
    });
    if (fresh) track("action", "worktree.new", { ok: true }, plan.hostId);
    track("action", "task.start", { ok: true, kind }, plan.hostId);
    taskStarted(`${plan.hostId}/${"thread" in started ? started.thread : started.terminal}`);
    return started;
  } catch (e) {
    const step = e instanceof StartError ? e.step : "agent";
    if (fresh && (step === "worktree" || (e instanceof StartError && e.worktree))) track("action", "worktree.new", { ok: step !== "worktree" }, plan.hostId);
    track("action", "task.start", { ok: false, step, ...(kind ? { kind } : {}) }, plan.hostId);
    throw e;
  }
}

async function start(plan: StartPlan, deps: StartDeps, decided: (what: StartWhat) => void): Promise<Started> {
  try {
    await deps.whenReady(plan.hostId);
  } catch (e) {
    throw new StartError(`Couldn't reach ${plan.hostName}: ${why(e)}`, "reach", null, false, true);
  }
  let settings = plan.settings;
  if (!settings)
    try {
      settings = (await inTime(deps.read<Settings | null>("read_settings", {}), READ_MS)) ?? {};
    } catch (e) {
      throw new StartError(`Couldn't read Settings › Agents on ${plan.hostName}: ${why(e)}`, "settings", null, false, e instanceof NoAnswer);
    }
  let branches = plan.branches;
  if (!branches)
    try {
      branches = (await inTime(deps.read<string[] | null>("local_branches", { repo: plan.repo }), READ_MS)) ?? [];
    } catch (e) {
      throw new StartError(`Couldn't read the branches on ${plan.hostName}: ${why(e)}`, "branches", null, false, e instanceof NoAnswer);
    }
  const what = plan.what(settings, branches);
  decided(what);
  let worktree: string;
  let made: string | null = null;
  if ("worktree" in what.where) worktree = what.where.worktree;
  else {
    const { branch, base } = what.where;
    try {
      worktree = made = await deps.newWorktree(what.project, branch, base);
    } catch (e) {
      throw new StartError(`Couldn't make the worktree ${branch}: ${why(e)}`, "worktree", null, false, e instanceof NoAnswer);
    }
  }
  const madeNote = made && "branch" in what.where ? `Made the worktree ${what.where.branch}, but couldn't ` : "Couldn't ";
  if (what.run === "terminal") {
    try {
      const created = await deps.request("CreateTerminal", createTerminalBody(worktree));
      if (!created || !("Terminal" in created)) throw new Error("The daemon didn't return the terminal.");
      return { terminal: created.Terminal, worktree, run: "terminal" };
    } catch (e) {
      throw new StartError(`${madeNote}open a terminal: ${why(e)}`, "terminal", made);
    }
  }
  const { kind, picked } = what.run;
  try {
    const body = createAgentBody({ worktree, kind, settings, prompt: what.prompt, taken: deps.namesIn(worktree), picked });
    const created = await deps.request("CreateAgent", body);
    if (!created || !("Agent" in created)) throw new Error("The daemon didn't return the thread.");
    return { thread: created.Agent, name: body.name, worktree, run: kind };
  } catch (e) {
    if (e instanceof NoAnswer) throw new StartError("The connection went before it said it had started. Look for the thread before starting it again.", "agent", made, true);
    throw new StartError(`${madeNote}start ${KIND_LABEL[kind]}: ${why(e)}`, "agent", made);
  }
}
