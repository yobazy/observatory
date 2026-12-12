// New task's Start, step by step: the machine it runs on reached, a new
// worktree when asked for one, then the agent or the terminal. A failure
// says which step failed; a worktree made before it is handed back, so the
// form picks it as the checkout and a retry doesn't make another. The
// machine and the daemon come in as `deps`, so the tests run it under Node.
import type { AgentKind, EntityId } from "@shared/nebula/types";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import { createAgentBody, createTerminalBody } from "./newTask";
import { taskStarted, track } from "@/metrics/track";

type Settings = Record<string, unknown>;

export interface StartPlan {
  hostId: string;
  hostName: string;
  /** The project's id on that machine. */
  project: string;
  /** An existing checkout, or a new worktree on `branch` from `base`. */
  where: { worktree: string } | { branch: string; base: string | null };
  run: { kind: AgentKind } | "terminal";
  prompt: string;
  settings: Settings;
}

export interface StartDeps {
  /** Wait for that machine, with its daemon's world in. */
  whenReady(hostId: string): Promise<void>;
  /** A phone newWorktree: CreateWorktree, then its row. Resolves with its id. */
  newWorktree(project: string, branch: string, base: string | null): Promise<string>;
  request(variant: string, body: Record<string, unknown>): Promise<EntityId | null>;
  /** The names the checkout's threads have, for the next `agent-N`. */
  namesIn(worktree: string): string[];
}

export type Started = { thread: string; worktree: string } | { terminal: string; worktree: string };

export class StartError extends Error {
  constructor(
    message: string,
    readonly step: "reach" | "worktree" | "agent" | "terminal",
    /** A worktree made on the way: pick it for the retry. */
    readonly worktree: string | null,
  ) {
    super(message);
  }
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Start, noted for the metrics (S79): how it went, the step a failure
 *  stopped at, and the thread, so its coming on screen is timed. */
export async function startTask(plan: StartPlan, deps: StartDeps): Promise<Started> {
  const kind = plan.run === "terminal" ? "terminal" : plan.run.kind;
  const fresh = "branch" in plan.where;
  try {
    const started = await start(plan, deps);
    if (fresh) track("action", "worktree.new", { ok: true }, plan.hostId);
    track("action", "task.start", { ok: true, kind }, plan.hostId);
    taskStarted(`${plan.hostId}/${"thread" in started ? started.thread : started.terminal}`);
    return started;
  } catch (e) {
    const step = e instanceof StartError ? e.step : "agent";
    if (fresh && (step === "worktree" || (e instanceof StartError && e.worktree))) track("action", "worktree.new", { ok: step !== "worktree" }, plan.hostId);
    track("action", "task.start", { ok: false, step, kind }, plan.hostId);
    throw e;
  }
}

async function start(plan: StartPlan, deps: StartDeps): Promise<Started> {
  try {
    await deps.whenReady(plan.hostId);
  } catch (e) {
    throw new StartError(`Couldn't reach ${plan.hostName}: ${why(e)}`, "reach", null);
  }
  let worktree: string;
  let made: string | null = null;
  if ("worktree" in plan.where) worktree = plan.where.worktree;
  else {
    const { branch, base } = plan.where;
    try {
      worktree = made = await deps.newWorktree(plan.project, branch, base);
    } catch (e) {
      throw new StartError(`Couldn't make the worktree ${branch}: ${why(e)}`, "worktree", null);
    }
  }
  const madeNote = made && "branch" in plan.where ? `Made the worktree ${plan.where.branch}, but couldn't ` : "Couldn't ";
  if (plan.run === "terminal") {
    try {
      const created = await deps.request("CreateTerminal", createTerminalBody(worktree));
      if (!created || !("Terminal" in created)) throw new Error("The daemon didn't return the terminal.");
      return { terminal: created.Terminal, worktree };
    } catch (e) {
      throw new StartError(`${madeNote}open a terminal: ${why(e)}`, "terminal", made);
    }
  }
  const { kind } = plan.run;
  try {
    const body = createAgentBody({ worktree, kind, settings: plan.settings, prompt: plan.prompt, taken: deps.namesIn(worktree) });
    const created = await deps.request("CreateAgent", body);
    if (!created || !("Agent" in created)) throw new Error("The daemon didn't return the thread.");
    return { thread: created.Agent, worktree };
  } catch (e) {
    throw new StartError(`${madeNote}start ${KIND_LABEL[kind]}: ${why(e)}`, "agent", made);
  }
}
