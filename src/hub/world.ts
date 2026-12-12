// The daemon's world as the phone knows it, kept up to date from its events
// (nebula's ServerEvent, mirrored in the desktop's src/nebula/types.ts). The
// same handling as the desktop's client.ts, without the desktop's own layers
// (status holds, leads). Pure, so its tests run under Node; the phone app
// imports it.
import type { Agent, LinkState, Project, ServerEvent, TerminalTab, Worktree } from "../nebula/types";
import { disconnectedAgents } from "../nebula/sessionStatus.ts";

export interface World {
  /** A Snapshot has come in since connecting. */
  loaded: boolean;
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
  terminals: Record<string, TerminalTab>;
  link: LinkState;
}

export const EMPTY: World = { loaded: false, projects: {}, worktrees: {}, agents: {}, terminals: {}, link: { state: "connecting" } };

const byId = <T extends { id: string }>(rows: T[]): Record<string, T> => Object.fromEntries(rows.map((r) => [r.id, r]));

function without<T>(rows: Record<string, T>, key: string): Record<string, T> {
  if (!(key in rows)) return rows;
  const next = { ...rows };
  delete next[key];
  return next;
}

/** `w` after `event`. Events it doesn't use (Ack, Error, output tails…)
 *  leave it as it was, the same object. */
export function reduce(w: World, event: ServerEvent): World {
  if ("Snapshot" in event) {
    const s = event.Snapshot;
    return {
      ...w,
      loaded: true,
      projects: byId(s.projects),
      worktrees: byId(s.worktrees),
      agents: byId(s.agents),
      terminals: byId(s.terminals),
    };
  }
  if ("EntityUpserted" in event) {
    const e = event.EntityUpserted.entity;
    if ("Project" in e) return { ...w, projects: { ...w.projects, [e.Project.id]: e.Project } };
    if ("Worktree" in e) return { ...w, worktrees: { ...w.worktrees, [e.Worktree.id]: e.Worktree } };
    if ("Agent" in e) return { ...w, agents: { ...w.agents, [e.Agent.id]: e.Agent } };
    if ("Terminal" in e) return { ...w, terminals: { ...w.terminals, [e.Terminal.id]: e.Terminal } };
    return w;
  }
  if ("EntityRemoved" in event) {
    const id = event.EntityRemoved.id;
    if ("Project" in id) {
      // A project takes its worktrees, and their threads, with it.
      const gone = new Set(Object.values(w.worktrees).filter((t) => t.project_id === id.Project).map((t) => t.id));
      return {
        ...w,
        projects: without(w.projects, id.Project),
        worktrees: Object.fromEntries(Object.entries(w.worktrees).filter(([k]) => !gone.has(k))),
        agents: Object.fromEntries(Object.entries(w.agents).filter(([, a]) => !gone.has(a.worktree_id))),
        terminals: Object.fromEntries(Object.entries(w.terminals).filter(([, t]) => !gone.has(t.worktree_id))),
      };
    }
    if ("Worktree" in id)
      return {
        ...w,
        worktrees: without(w.worktrees, id.Worktree),
        agents: Object.fromEntries(Object.entries(w.agents).filter(([, a]) => a.worktree_id !== id.Worktree)),
        terminals: Object.fromEntries(Object.entries(w.terminals).filter(([, t]) => t.worktree_id !== id.Worktree)),
      };
    if ("Agent" in id) return { ...w, agents: without(w.agents, id.Agent) };
    if ("Terminal" in id) return { ...w, terminals: without(w.terminals, id.Terminal) };
    return w;
  }
  if ("StatusChanged" in event) {
    const { agent, status, changed_at, unseen } = event.StatusChanged;
    const prev = w.agents[agent];
    if (!prev) return w;
    return { ...w, agents: { ...w.agents, [agent]: { ...prev, status, status_changed_at: changed_at, unseen } } };
  }
  if ("SessionExited" in event) {
    const s = event.SessionExited.session;
    if ("Agent" in s && w.agents[s.Agent]) return { ...w, agents: { ...w.agents, [s.Agent]: { ...w.agents[s.Agent], alive: false } } };
    if ("Terminal" in s && w.terminals[s.Terminal])
      return { ...w, terminals: { ...w.terminals, [s.Terminal]: { ...w.terminals[s.Terminal], alive: false } } };
    return w;
  }
  return w;
}

/** The link to the daemon changed. While it's down, a thread that was
 *  working or waiting shows disconnected, as on the desktop
 *  (sessionStatus.ts): nothing vouches for it now. The next Snapshot puts
 *  the real status back. */
export function withLink(w: World, link: LinkState): World {
  if (link.state !== "disconnected") return { ...w, link };
  return { ...w, link, agents: disconnectedAgents(w.agents) };
}
