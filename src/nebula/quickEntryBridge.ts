// The main window's side of Quick entry (S99, quickEntry.ts): tells the box
// the projects and whether an assistant runs each time it opens, and does
// what it sends. To the assistant (until S97, the desktop's top lead) a
// message goes to its thread the way its chat sends one; to a project it's
// New task's start with the project's defaults: the machine it would pick,
// its main checkout (or a new worktree, when Settings say new tasks get
// one), the default agent and care. ⌘Enter shows the thread here too.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { createAgent, defaultKind } from "./actions";
import { allBatches, capNote, globalCap, queueNewTask, workingNow } from "./batch";
import { kickBatches } from "./batchRunner";
import { freeName, suggestBranch } from "./branches";
import { allCards, cardFor } from "./cards";
import { isPreview, readSettings } from "./client";
import { takenBranches } from "./fanout";
import { sidebarList } from "./hiddenProjects";
import { TOP_LEAD_NAME } from "./lead";
import { withAskLine } from "./leadAsk";
import { openLeadChat } from "./leadCalls";
import { askLineNow } from "./leadRunner";
import { machineList } from "./machines";
import { trackStart } from "./metricsDesktop";
import { enqueue } from "./queue";
import { defaultMachine, rememberMachine, runOnChoices } from "./runOn";
import { workBase } from "./startFrom";
import { getState, sortedProjects, subscribe } from "./store";
import { openThread } from "./miniBoardBridge";
import { savePrefs } from "./theme";
import { newWorktree } from "./worktrees";
import { fallbackProject, LAST_KEY, routeOf, type QuickResult, type QuickSend, type QuickTargets } from "./quickEntry";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clip = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The top lead's thread when it runs: until S97, the assistant. */
function assistantAgent() {
  const s = getState();
  const id = s.prefs.topLead?.agentId;
  const a = id ? s.agents[id] : undefined;
  return a && !a.archived ? a : null;
}

/** What the box shows: the projects (⌘ numbers as the sidebar has them),
 *  the assistant, and the last project used for when there's none. */
export function quickTargets(): QuickTargets {
  const s = getState();
  const sorted = sortedProjects(s);
  const keyed = sidebarList(sorted, s.prefs).keyed.slice(0, 9);
  const projects = sorted.map((p) => {
    const i = keyed.indexOf(p);
    return { id: p.id, name: p.name, key: i < 0 ? null : i + 1 };
  });
  let lastQuick: string | null = null;
  try {
    lastQuick = localStorage.getItem(LAST_KEY);
  } catch {
    // None kept.
  }
  return {
    projects,
    assistant: assistantAgent() ? TOP_LEAD_NAME : null,
    fallback: fallbackProject({ selected: s.selectedProject, lastQuick, projects }),
  };
}

/** New task's start in `projectId` with its defaults: the agent's id, or
 *  null when it waits in Dispatch for a slot, as New task's Enter does then. */
export async function startIn(projectId: string, text: string): Promise<{ agentId: string | null; note: string }> {
  const s = getState();
  const project = s.projects[projectId];
  if (!project) throw new Error("That project is gone.");
  const settings = await readSettings().catch(() => ({}) as Record<string, unknown>);
  const kind = defaultKind(settings);
  // The machine New task would pick: where it ran last, else Settings'.
  const choices = runOnChoices(s, projectId, machineList(s.prefs).map((p) => p.name));
  const { machine } = defaultMachine(s.prefs, project.repo_path, choices);
  const chosen = choices.find((c) => c.machine === machine);
  const runProject = chosen?.projectId;
  if (!runProject) throw new Error(`${project.name} isn't set up on ${chosen?.label ?? "that machine"} yet.`);
  if (!chosen.ready) throw new Error(`${chosen.label} can't be reached, so nothing can start there now.`);
  const fresh = settings.quick_prompt_new_worktree === true;
  // Every slot taken: it waits in Dispatch's line, as New task's Enter has it.
  const working = workingNow(allBatches().flatMap((b) => b.tasks), s.agents);
  if (capNote(working, globalCap(s.prefs.dispatchCap))) {
    queueNewTask({ text, projectId: runProject, worktreeId: null, branch: fresh ? suggestBranch(text) : "", kind }, allCards());
    kickBatches();
    return { agentId: null, note: `Queued in ${project.name}: it starts when a slot frees.` };
  }
  let worktree: string | undefined;
  if (fresh) {
    const branch = freeName(suggestBranch(text) || "task", await takenBranches(runProject));
    worktree = await newWorktree(runProject, branch, workBase(cardFor(projectId), settings.worktree_base_branch).ref);
  } else {
    // Its main checkout, as New task picks first.
    const trees = Object.values(getState().worktrees).filter((w) => w.project_id === runProject);
    worktree = (trees.find((w) => w.is_main) ?? trees.sort((a, b) => a.sort_order - b.sort_order)[0])?.id;
  }
  if (!worktree) throw new Error(`${project.name} has no checkout to start in.`);
  const agentId = await createAgent({ worktree, kind, settings, prompt: withAskLine(text, askLineNow(projectId)), select: false });
  trackStart(agentId, kind);
  if (!agentId) throw new Error("The daemon didn't return the new task.");
  const remembered = rememberMachine(getState().prefs, project.repo_path, machine);
  if (remembered) void savePrefs({ ...getState().prefs, ...remembered }).catch(() => {});
  return { agentId, note: `Started “${clip(text)}” in ${project.name}.` };
}

/** Open a thread just started, once nebula has said it exists (opened
 *  before, the selection is dropped as a thread that's gone). */
export function openWhenThere(agentId: string, waitMs = 20_000) {
  if (getState().agents[agentId]) return openThread(agentId);
  const off = subscribe(() => {
    if (!getState().agents[agentId]) return;
    off();
    clearTimeout(timer);
    openThread(agentId);
  });
  const timer = setTimeout(off, waitMs);
}

/** Do what the box sent, and say how it went. */
export async function quickSend(send: QuickSend): Promise<QuickResult> {
  const route = routeOf(send.target, quickTargets());
  try {
    if (route.to === "nowhere") throw new Error(route.line);
    if (route.to === "assistant") {
      const lead = assistantAgent();
      if (!lead) throw new Error("The assistant stopped. Send it again to start a task instead.");
      const how = await enqueue(lead, send.text, { stay: true });
      if (send.open) {
        openLeadChat(lead.id);
        void invoke("show_main_window").catch(() => {});
      }
      return { id: send.id, ok: true, note: how === "queued" ? `${TOP_LEAD_NAME} is busy; it gets this when its turn ends.` : `Sent to ${TOP_LEAD_NAME}.` };
    }
    const started = await startIn(route.id, send.text);
    try {
      localStorage.setItem(LAST_KEY, route.id);
    } catch {
      // The main window's open project still says which.
    }
    if (send.open && started.agentId) openWhenThere(started.agentId);
    return { id: send.id, ok: true, note: route.fellBack ? `No assistant is running. ${started.note}` : started.note };
  } catch (e) {
    return { id: send.id, ok: false, note: `Couldn't send it: ${errText(e)}` };
  }
}

/** Mount once, in the main window. */
export function useQuickEntryBridge() {
  useEffect(() => {
    if (isPreview()) return;
    const offs = [
      listen("quick://hello", () => void emitTo("quick", "quick://targets", quickTargets()).catch(() => {})),
      listen<QuickSend>("quick://send", (e) => {
        void quickSend(e.payload).then((r) => {
          void emitTo("quick", "quick://result", r).catch(() => {});
          // The box hid on send: bring it back with the draft and why.
          if (!r.ok) void invoke("quick_entry", { show: true }).catch(() => {});
        });
      }),
    ];
    // A box left open from before this window reloaded asks again.
    void Promise.all(offs)
      .then(() => emitTo("quick", "quick://targets", quickTargets()))
      .catch(() => {});
    return () => offs.forEach((p) => void p.then((off) => off()));
  }, []);
}
