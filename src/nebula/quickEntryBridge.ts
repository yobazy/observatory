// The main window's side of Quick entry (S99, quickEntry.ts): tells the box
// the projects and whether an assistant runs each time it opens, and does
// what it sends. To the assistant (the one on its home machine, S158, else the
// top lead) a
// message goes to its thread the way its chat sends one; to a project it's
// New task's start with the project's defaults: the machine it would pick,
// its main checkout (or a new worktree, when Settings say new tasks get
// one), the default agent and care. ⌘Enter shows the thread here too.
//
// S144: the box also sends commands (S142's actions). They're read again
// against this window's state and run through S142's runner with the "Do:"
// rows' deps, which App hands in. Navigating brings this window forward on
// the place; the rest leave you where you were, unless ⌘Enter asked to see
// the thread. Several matches open ⌘K here with the text.
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { settingsFor } from "./settingsFor";
import { createAgent, defaultKind } from "./actions";
import { pressedSend } from "./appSaid";
import { placeOf } from "./appDrive.ts";
import { goPlace } from "./appMove";
import { ASSISTANT_NAME, assistantWhere } from "./assistantHere";
import { STARTS_HERE } from "./assistantStatus";
import { isConnecting } from "./reach";
import { useAssistantWatch } from "./assistantSync";
import { queueNewTask } from "./batch";
import { waitFor } from "./launchRoom";
import { readLoad } from "./machineLoadWatch";
import { kickBatches } from "./batchRunner";
import { freeName, suggestBranch } from "./branches";
import { allCards, cardFor } from "./cards";
import { isPreview, readSettings } from "./client";
import { takenBranches } from "./fanout";
import { sidebarList } from "./hiddenProjects";
import { withAskLine } from "./leadAsk";
import { namedLeads, openLeadChat, readLog } from "./leadCalls";
import { sayToLead } from "./leadDeskActions";
import { askLineNow } from "./leadRunner";
import { machineList } from "./machines";
import { trackStart } from "./metricsDesktop";
import { petListens, tellPet } from "./petHeard";
import { enqueue } from "./queue";
import { defaultMachine, rememberMachine, runOnChoices } from "./runOn";
import { workBase } from "./startFrom";
import { isPicked, type Picked } from "./startModel";
import { flash, getState, openSettings, sortedProjects, subscribe } from "./store";
import { intentWorld } from "./intentWorld";
import { runAction, type DoDeps } from "./intentRun";
import type { Action } from "./intent";
import { openThread } from "./miniBoardBridge";
import { savePrefs } from "./theme";
import type { Agent, AgentKind, AgentPreset } from "./types";
import { newWorktree } from "./worktrees";
import { fallbackProject, LAST_KEY, quickNote, resolveDo, routeOf, type QuickResult, type QuickSend, type QuickTargets } from "./quickEntry";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clip = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The top lead, as you ask for it by name. */
export const TOP_LEAD = "the top lead";

/** The top lead's thread, while it runs. */
export function topLeadAgent(): Agent | null {
  const s = getState();
  const a = s.agents[s.prefs.topLead?.agentId ?? ""];
  return a && !a.archived ? a : null;
}

/** Who a question goes to: the assistant (S158), or the top lead when there's
 *  no assistant. Null while its machine can't be reached: a question to it
 *  isn't handed to someone else without a word. */
export function assistantAgent(): { agent: Agent; name: string } | null {
  const s = getState();
  const at = assistantWhere(s);
  if (at.state === "on") return { agent: at.agent, name: ASSISTANT_NAME };
  const a = at.state === "away" ? null : topLeadAgent();
  return a && { agent: a, name: TOP_LEAD };
}

/** Show the chat of who answers. */
export const openAssistant = openLeadChat;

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
  const where = assistantWhere(s);
  let lastQuick: string | null = null;
  try {
    lastQuick = localStorage.getItem(LAST_KEY);
  } catch {
    // None kept.
  }
  return {
    projects,
    assistant: assistantAgent()?.name ?? null,
    away: where.state === "away" ? where.machine : null,
    connecting: where.state === "away" && isConnecting(s.hubs[where.machine]),
    lead: !!topLeadAgent(),
    leads: namedLeads(s),
    starting: where.state !== "none" ? undefined : s.prefs.assistantOn ? STARTS_HERE : s.prefs.assistantHome ? "Try again in a moment" : undefined,
    fallback: fallbackProject({ selected: s.selectedProject, lastQuick, projects }),
    world: intentWorld(s),
  };
}

/** What a start can ask for over New task's defaults (the corner pet's). */
export interface StartWith {
  /** The agent, model and effort, for this thread only. */
  launch?: Picked & { kind: AgentKind };
  preset?: AgentPreset;
  /** In its main checkout, whatever Settings say: an idea's has no branch. */
  inMain?: boolean;
  /** Home's picks (S172): the machine (null: this Mac), a new worktree or
   *  the main checkout, and the settings of where it runs. */
  machine?: string | null;
  fresh?: boolean;
  settings?: Record<string, unknown>;
}

/** New task's start in `projectId` with its defaults: the agent's id, or
 *  null when it waits in Dispatch for room, as New task's Enter does then.
 *  With a model picked it starts now. */
export async function startIn(projectId: string, text: string, how: StartWith = {}): Promise<{ agentId: string | null; note: string }> {
  const s = getState();
  const project = s.projects[projectId];
  if (!project) throw new Error("That project is gone.");
  const settings = how.settings ?? (await readSettings().catch(() => ({}) as Record<string, unknown>));
  const kind = how.launch?.kind ?? defaultKind(settings);
  // The machine New task would pick: where it ran last, else Settings'.
  const choices = runOnChoices(s, projectId, machineList(s.prefs).map((p) => p.name));
  const machine = how.machine !== undefined ? how.machine : defaultMachine(s.prefs, project.repo_path, choices).machine;
  const chosen = choices.find((c) => c.machine === machine);
  const runProject = chosen?.projectId;
  if (!runProject) throw new Error(`${project.name} isn't set up on ${chosen?.label ?? "that machine"} yet.`);
  if (!chosen.ready) throw new Error(`${chosen.label} can't be reached, so nothing can start there now.`);
  const fresh = !how.inMain && (how.fresh ?? settings.quick_prompt_new_worktree === true);
  // No room there: it waits in Dispatch's line, as New task's Enter has it.
  const canWait = !how.inMain && !how.preset && !how.launch?.custom_harness && !isPicked(how.launch);
  if (canWait) await readLoad(s.machineOf[runProject] ?? null, 10_000);
  const why = canWait ? waitFor(runProject) : null;
  if (why) {
    queueNewTask({ text, projectId: runProject, worktreeId: null, branch: fresh ? suggestBranch(text) : "", kind }, allCards());
    kickBatches();
    return { agentId: null, note: `Queued in ${project.name}: ${why}.` };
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
  const runs = how.launch?.custom_harness ? await settingsFor(worktree, settings) : settings;
  const agentId = await createAgent({ worktree, kind, settings: runs, preset: how.preset, launch: how.launch, prompt: withAskLine(text, askLineNow(projectId)), select: false });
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
  const timer = setTimeout(() => {
    off();
    flash("It started, but its thread hasn't shown up yet. It will be in the list once it has.", 8000);
  }, waitMs);
}

/** What running a command takes from the app (App.tsx): the "Do:" rows'
 *  deps (doActions.ts), their notices said through `say`, and ⌘K opened on
 *  some text. */
export interface QuickApp<C = unknown> {
  deps: (say: typeof flash) => DoDeps<C>;
  openPalette: (text: string) => void;
}

const showMain = () => void invoke("show_main_window").catch(() => {});

/** Run a command the box sent, read again against this window now. */
async function quickDo<C>(send: QuickSend, sent: Action, app: QuickApp<C>): Promise<QuickResult> {
  const world = intentWorld(getState());
  const got = resolveDo(sent, world);
  if (!got.ok) return { id: send.id, ok: false, note: got.note };
  const action = got.action;
  // Done says what it did in a notice (with Undo); the box says it too.
  const heard = { last: null as string | null };
  const base = app.deps((text, ms, act) => {
    heard.last = text;
    flash(text, ms, act);
  });
  const shown = action.kind === "navigate" || send.open;
  const deps: DoDeps<C> = {
    ...base,
    // A thread just started opens only when ⌘Enter asked to see it.
    openThread: (id) => {
      if (!shown) return;
      base.openThread(id);
      showMain();
    },
  };
  // Going somewhere: tinted, with Back (S175).
  if (action.kind === "navigate" && goPlace(placeOf(action.to, world))) {
    showMain();
    return { id: send.id, ok: true, note: quickNote(action, { ok: true, note: null }, world) };
  }
  const r = await runAction(action, deps);
  if (r.ok && action.kind === "navigate") showMain();
  else if (r.ok && send.open && "thread" in action) deps.openThread(action.thread);
  return { id: send.id, ok: r.ok, note: quickNote(action, { ok: r.ok, note: r.note ?? heard.last }, world) };
}

/** The reads of what went before, which the next send waits for. */
let before: Promise<unknown> = Promise.resolve();

/** Have the pet bring back the answer to what the box sent `agent`, once it's
 *  gone. Its place in the log is read before it goes, for a quick answer; a
 *  slow read isn't waited on, and it's found by its time then. The pet's own
 *  sends (no id) it keeps itself. Two close together go in the order you
 *  sent them, however long each read takes. */
async function asking(send: QuickSend, agent: Agent): Promise<() => void> {
  if (!send.id || !petListens()) return () => {};
  const at = Date.now();
  const read = Promise.race([readLog(agent).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
  const turn = before.then(() => read);
  before = turn;
  const log = await turn;
  const asked = { agentId: agent.id, machine: getState().machineOf[agent.id] ?? null, text: send.text.trim(), at, after: log?.entries[log.entries.length - 1]?.n ?? -1 };
  return () => tellPet(asked);
}

/** Do what the box sent, and say how it went. */
export async function quickSend<C>(send: QuickSend, app: QuickApp<C>): Promise<QuickResult> {
  if (send.palette) {
    app.openPalette(send.text);
    showMain();
    return { id: send.id, ok: true, note: "Opened ⌘K in Observatory, to pick which" };
  }
  if (send.do) return quickDo(send, send.do, app);
  const route = routeOf(send.target, quickTargets(), send.exact ? "" : send.text);
  try {
    if (route.to === "nowhere") throw new Error(route.line);
    if (route.to === "open") {
      const who = route.what === "lead" ? topLeadAgent() : assistantAgent()?.agent;
      if (route.what === "settings") openSettings({ tab: "Assistant", row: "assistant-home" });
      else if (who) openAssistant(who.id);
      showMain();
      return { id: send.id, ok: true, note: route.line.replace(/^Opens/, "Opened") };
    }
    if (route.to === "lead") {
      const lead = topLeadAgent();
      if (!lead) throw new Error("The top lead isn't running.");
      const heard = await asking(send, lead);
      const how = await sayToLead(lead, send.text);
      heard();
      if (send.open) {
        openAssistant(lead.id);
        showMain();
      }
      return { id: send.id, ok: true, note: how === "queued" ? waitsFor("The top lead", lead) : "Sent to the top lead." };
    }
    if (route.to === "projectLead") {
      const lead = getState().agents[route.agentId];
      if (!lead || lead.archived) throw new Error(`${route.name}'s lead isn't running.`);
      const how = route.open ? null : await sayToLead(lead, send.text);
      if (send.open || route.open) {
        openLeadChat(lead.id);
        showMain();
      }
      return { id: send.id, ok: true, note: !how ? `Opened ${route.name}'s lead.` : how === "queued" ? waitsFor(`${route.name}'s lead`, lead) : `Sent to ${route.name}'s lead.` };
    }
    if (route.to === "assistant") {
      const to = assistantAgent();
      if (!to) throw new Error("The assistant stopped. Send it again to start a task instead.");
      const heard = await asking(send, to.agent);
      pressedSend(to.agent.id, send.text);
      const how = await enqueue(to.agent, send.text, { stay: true });
      heard();
      if (send.open) {
        openAssistant(to.agent.id);
        void invoke("show_main_window").catch(() => {});
      }
      return { id: send.id, ok: true, note: how === "queued" ? waitsFor(to.name, to.agent) : `Sent to ${to.name}.` };
    }
    const started = await startIn(route.id, route.text ?? send.text);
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
export function useQuickEntryBridge<C>(app: QuickApp<C>) {
  const latest = useRef(app);
  latest.current = app;
  useAssistantWatch();
  // The box shows who can be asked now, not when it was opened: pc may have come back since.
  const { assistant, away, connecting, starting, lead } = quickTargets();
  const who = [assistant, away, connecting, starting, lead].join("\n");
  useEffect(() => {
    if (!isPreview()) void emitTo("quick", "quick://targets", quickTargets()).catch(() => {});
  }, [who]);
  useEffect(() => {
    if (isPreview()) return;
    const offs = [
      listen("quick://hello", () => void emitTo("quick", "quick://targets", quickTargets()).catch(() => {})),
      listen<QuickSend>("quick://send", (e) => {
        void quickSend(e.payload, latest.current).then((r) => {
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

/** Why what you sent waits, and until when. */
export function waitsFor(name: string, agent: Pick<Agent, "id" | "status">): string {
  const status = getState().agents[agent.id]?.status ?? agent.status;
  if (status === "terminated" || status === "disconnected") return `${name} has stopped; it gets this once it's restarted.`;
  if (status === "needs_feedback") return `${name} is waiting on a choice in its chat; it gets this after.`;
  return `${name} is busy; it gets this when its turn ends.`;
}
