// Where observatory:// links come in: at launch, and while the app runs.
// Each becomes a filled-in New task dialog, once the projects have loaded;
// a lead's follow-up link opens its thread with the prompt in the reply box,
// and a thread link (Copy link to thread) opens the thread.
import { addProjectFor } from "../components/AddProjectDialog";
import { isChats } from "./chats";
import { moveThread } from "./moveThread";
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { flash, getState, listedProject, projectOfWorktree, setState, subscribe } from "./store";
import { fromLabel, linkAction, matchProject, parseFollowUp, parseHandoff, linkedThread } from "./handoff";
import { allCards } from "./cards";
import { addToDraft } from "./drafts";
import { checkFollowUp, checkNewTask, runningLeads } from "./lead";
import { levelOf, type LeadLevel } from "./leadLevel";
import { setPaneMode } from "./pane";
import { mainOnly } from "./mainOnly";

export interface Handoff {
  projectId: string | null;
  /** The project as the link named it. */
  named: string | null;
  prompt: string;
  /** "From <task> in <project>", or "From a link". */
  from: string;
  /** The machine the project was just made on (moveThread.ts). */
  madeOn?: string | null;
}

/** The project lead a thread is, with its project and level, or null. */
function leadOf(agentId: string): { projectId: string; name: string; level: LeadLevel } | null {
  const s = getState();
  for (const [projectId, card] of Object.entries(allCards()))
    if (card.lead?.agentId === agentId && s.projects[projectId]) return { projectId, name: s.projects[projectId].name, level: levelOf(card.lead) };
  return null;
}

/** Each project's lead's level, by project. */
function levels(): Record<string, LeadLevel> {
  const out: Record<string, LeadLevel> = {};
  for (const [projectId, card] of Object.entries(allCards())) if (card.lead) out[projectId] = levelOf(card.lead);
  return out;
}

function toHandoff(url: string): Handoff | null {
  const parsed = parseHandoff(url);
  if ("error" in parsed) {
    flash(parsed.error, 6000);
    return null;
  }
  const s = getState();
  const project = matchProject(Object.values(s.projects), parsed.project);
  // A lead's link opens only within its level, in its own project.
  const checked = checkNewTask({ projectId: project?.id ?? null, named: parsed.project, from: parsed.from }, leadOf);
  if ("error" in checked) {
    flash(checked.error, 6000);
    return null;
  }
  return {
    projectId: checked.projectId,
    named: parsed.project,
    prompt: parsed.prompt,
    from: fromLabel(parsed.from, s.agents, (w) => projectOfWorktree(s, w)),
  };
}

/** A follow-up from a project's lead: its thread opens in the Read view with
 *  the prompt in the reply box, for you to send. Refused with a flash when
 *  the thread isn't in that lead's project. */
export function openFollowUp(url: string): boolean {
  const parsed = parseFollowUp(url);
  if ("error" in parsed) {
    flash(parsed.error, 6000);
    return false;
  }
  const s = getState();
  const projectOf = (id: string) => {
    const a = Object.hasOwn(s.agents, id) ? s.agents[id] : undefined;
    return (a && projectOfWorktree(s, a.worktree_id)?.id) || null;
  };
  const ok = checkFollowUp(parsed, s.agents, projectOf, runningLeads(allCards(), s.agents, s.projects), levels());
  if ("error" in ok) {
    flash(ok.error, 6000);
    return false;
  }
  if (!Object.hasOwn(s.agents, ok.agentId)) return false;
  const agent = s.agents[ok.agentId];
  addToDraft(agent.id, parsed.prompt);
  setPaneMode("read");
  setState({ view: "sessions", selectedProject: projectOf(agent.id) ?? s.selectedProject, selectedSession: { Agent: agent.id } });
  flash(`A follow-up for ${agent.name} from its lead is in the reply box`);
  return true;
}

/** A thread link (S120): the thread opens in the Read view, or a flash says
 *  it's gone. */
export function openThreadLink(url: string): boolean {
  const s = getState();
  const agent = linkedThread(url, s.agents);
  if ("error" in agent) {
    flash(agent.error, 6000);
    return false;
  }
  setPaneMode("read");
  setState({ view: "sessions", selectedProject: projectOfWorktree(s, agent.worktree_id)?.id ?? s.selectedProject, selectedSession: { Agent: agent.id } });
  return true;
}

const askers = new Set<(h: Handoff) => void>();
const handOver = mainOnly("a reply's task", (h: Handoff) => askers.forEach((f) => f(h)));

/** A task `agentId`'s reply offers, in New task's box for you to read, change
 *  and start, in the thread's own project. */
export function offerTask(agentId: string, prompt: string) {
  const s = getState();
  const agent = Object.hasOwn(s.agents, agentId) ? s.agents[agentId] : undefined;
  const project = agent && projectOfWorktree(s, agent.worktree_id);
  if (!project) return flash("Couldn't find the thread's project.");
  // Out of a chat, it could be for any project: you pick.
  handOver({ projectId: isChats(project) ? null : listedProject(s, project.id), named: null, prompt, from: `${fromLabel(agentId, s.agents, () => project)}, in its words` });
}

/** A project `agentId`'s reply offers, in Add a project's box on the thread's
 *  own machine, for you to check and make. A chat then goes on in it: New task
 *  opens there on what you both said. Another thread stays where it is. */
export const offerProject = mainOnly("a reply's project", (agentId: string, offer: { name: string; url: string | null }) => {
  const s = getState();
  const agent = Object.hasOwn(s.agents, agentId) ? s.agents[agentId] : undefined;
  const from = agent && projectOfWorktree(s, agent.worktree_id);
  if (!from) return flash("Couldn't find the thread.");
  addProjectFor(offer.url ? "clone" : "create", s.machineOf[from.id] ?? null, {
    seed: offer.url ?? offer.name,
    onAdded: (added) => {
      const now = getState().agents[agentId];
      const projectId = listedProject(getState(), added);
      if (isChats(from) && now && !now.archived) void moveThread(now, { projectId, madeOn: getState().machineOf[added] ?? null });
      else flash(`${offer.name} is in your projects now`);
    },
  });
});

export function useHandoffLinks(open: (h: Handoff) => void) {
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const ask = (h: Handoff) => openRef.current(h);
    askers.add(ask);
    return () => void askers.delete(ask);
  }, []);
  useEffect(() => {
    if (isPreview()) return;
    const pending: string[] = [];
    let off: (() => void) | undefined;
    let unlisten: (() => void) | undefined;
    let live = true;
    // Links that arrive before the projects do wait for them.
    const drain = () => {
      if (!getState().loaded || !pending.length) return;
      const url = pending.pop()!;
      pending.length = 0;
      const action = linkAction(url);
      if (action === "follow-up" || action === "thread") {
        if (action === "thread" ? openThreadLink(url) : openFollowUp(url)) void invoke("show_main_window").catch(() => {});
        return;
      }
      const h = toHandoff(url);
      if (!h) return;
      void invoke("show_main_window").catch(() => {});
      openRef.current(h);
    };
    const take = (urls: string[] | null | undefined) => {
      const ours = (urls ?? []).filter((u) => u.startsWith("observatory:"));
      if (!ours.length) return;
      pending.push(...ours);
      drain();
    };
    off = subscribe(drain);
    void import("@tauri-apps/plugin-deep-link").then(async ({ getCurrent, onOpenUrl }) => {
      const stop = await onOpenUrl(take);
      if (!live) return stop();
      unlisten = stop;
      take(await getCurrent());
    });
    return () => {
      live = false;
      off?.();
      unlisten?.();
    };
  }, []);
}
