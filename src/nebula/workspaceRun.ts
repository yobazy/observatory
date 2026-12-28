// A workspace's plan as it stands in the app (S207, workspacePlan.ts): whose
// turn it is by its thread as it is now, an agent's steps sent to a thread,
// and the watch for what that thread reports of them.
import { useEffect, useReducer } from "react";
import { invoke } from "@tauri-apps/api/core";
import { createAgent, followUp } from "./actions";
import { allCards } from "./cards";
import { isPreview } from "./client";
import { leadIds } from "./lead";
import { heldNow, reports } from "./sharedTaskStore";
import { statusLine } from "./status";
import { getState, type State } from "./store";
import type { Transcript } from "./transcript";
import type { Agent, AgentKind } from "./types";
import { asTask, currentStep, jobFor, letBe, sent, tookReports, turnOf, type Turn } from "./workspacePlan";
import { projectOf, type Workspace } from "./workspaces";
import { changeWorkspaces, useWorkspaces, workspaceNow } from "./workspaceStore";

/** Whose turn it is in `w`, and in a line why an agent's step waits on you. */
export function turnNow(s: State, w: Workspace): { turn: Turn | null; why: string | null } {
  const step = currentStep(w);
  const held = heldNow(s, asTask(w));
  const thread = step?.thread ? s.agents[step.thread] : undefined;
  const asks = thread?.status === "needs_feedback";
  const turn = turnOf(w, held, asks);
  if (!held) return { turn, why: null };
  const name = thread?.name ?? "Its thread";
  if (step?.failed) return { turn, why: `${name} said it failed: ${step.failed}` };
  const line = asks ? statusLine(thread!) : null;
  return { turn, why: line ? `${name} asks: ${line}` : held.replace(/^Its thread/, () => name) };
}

/** Looks again every 5 s while a turn is out: a report that doesn't come
 *  changes nothing else that would redraw. */
export function useTurnClock() {
  const on = useWorkspaces().some((w) => w.run);
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(again, 5000);
    return () => clearInterval(timer);
  }, [on]);
}

// ---- sending ----

/** The threads its agent steps can go to: its own, then the rest of its
 *  project's that are in no workspace. */
export function takers(s: State, w: Workspace, all: readonly Workspace[]): Agent[] {
  const project = projectOf(s, w);
  const placed = new Set(all.flatMap((x) => (x.id === w.id ? [] : x.threads)));
  const leads = leadIds(allCards(), s.prefs.topLead);
  const mine = (a: Agent) => Number(w.threads.includes(a.id));
  return Object.values(s.agents)
    .filter((a) => !a.archived && a.role === "worker" && !leads.has(a.id) && reports(a.kind) && !placed.has(a.id) && s.worktrees[a.worktree_id]?.project_id === project?.id)
    .sort((a, b) => mine(b) - mine(a) || b.status_changed_at - a.status_changed_at);
}

/** Whether a thread can take a turn now: it's at rest, with no other plan's steps. */
export const canTake = (a: Agent, all: readonly Workspace[]) => ["finished", "fresh"].includes(a.status) && !all.some((w) => w.run?.thread === a.id);

export type SendTo = { agent: Agent } | { worktree: string; kind: AgentKind; settings: Record<string, unknown> };

const UNSAVED = "The plan couldn't be saved";

/** Send the agent's steps from here to your next one. Throws when they didn't go. */
export async function sendSteps(id: string, to: SendTo): Promise<void> {
  const w = workspaceNow(id);
  if (!w) throw new Error("This workspace isn't here any more");
  const job = jobFor(w, crypto.randomUUID());
  const note = (thread: string) => changeWorkspaces((list) => sent(list, id, job, thread, Date.now()));
  if ("agent" in to) {
    // Noted before it goes, so what the thread reports is always known.
    if (!(await note(to.agent.id))) throw new Error(`${UNSAVED}, so nothing was sent`);
    try {
      await followUp(to.agent, job.prompt, { select: false });
    } catch (e) {
      await changeWorkspaces((list) => letBe(list, id, Date.now()));
      throw e;
    }
    return;
  }
  const thread = await createAgent({ worktree: to.worktree, kind: to.kind, settings: to.settings, prompt: job.prompt, select: false, name: w.name });
  if (!thread) throw new Error("The thread didn't start");
  if (!(await note(thread))) throw new Error(`${UNSAVED}: the thread started, but its reports won't tick these steps`);
}

// ---- what comes back ----

/** Workspaces whose thread is being read. */
const reading = new Set<string>();

// A turn ending never completes a step: only a line of the agent's own with
// the token sent in this turn does.
async function read(w: Workspace) {
  const a = w.run && getState().agents[w.run.thread];
  if (!a?.session_id || !reports(a.kind) || reading.has(w.id)) return;
  reading.add(w.id);
  try {
    const log = await invoke<Transcript | null>("thread_transcript", { session: a.session_id, kind: a.kind, from: null, last: 20, talk: true }).catch(() => null);
    const text = log?.entries.filter((e) => e.kind === "claude").map((e) => e.text).join("\n");
    if (text) await changeWorkspaces((list) => tookReports(list, w.id, text, Date.now()));
  } finally {
    reading.delete(w.id);
  }
}

/** Mount once, in the main window (appHooks.ts): read the threads at work on
 *  plans for their reports. */
export function usePlanReports() {
  const list = useWorkspaces();
  useEffect(() => {
    const out = list.filter((w) => w.run);
    if (isPreview() || !out.length) return;
    const poll = () => out.forEach((w) => void read(w));
    poll();
    const timer = setInterval(poll, 10_000);
    return () => clearInterval(timer);
  }, [list]);
}
