// What the phone's Home (S172) matches a task with: each project once,
// however many machines have it, with its threads on all of them, and who a
// question can go to. The matching is the desktop's (homeRoute.ts). Pure,
// so its tests run under Node.
import { withoutAddedLine } from "@shared/nebula/addedLines";
import { isAssistant } from "@shared/nebula/assistant";
import { isChats } from "@shared/nebula/chats";
import { lastPromptedAt } from "@shared/nebula/threadOrder";
import type { HomeProject } from "@shared/nebula/homeRoute";
import type { NamedLead } from "@shared/nebula/leadNamed";
import type { QuickTargets } from "@shared/nebula/quickEntry";
import type { Machine, ProjectGroup } from "./projectGroups";
import type { World } from "./reducer";

/** Prompts read per thread, the newest: what it's been on. */
const PROMPTS = 4;

export function homeProjects(groups: readonly ProjectGroup[], machines: readonly (Machine & { world: World })[]): HomeProject[] {
  const of = new Map<string, HomeProject>();
  const out: HomeProject[] = [];
  for (const g of groups) {
    const p = { id: g.key, name: g.name, about: "", threads: [] as string[], at: 0 };
    let own = false;
    for (const l of g.locations) {
      const there = machines.find((m) => m.hostId === l.hostId)?.world.projects[l.projectId];
      // The assistant's folder is its chat and the chats' is theirs, not projects.
      if (there && (isAssistant(there) || isChats(there))) own = true;
      of.set(`${l.hostId}\n${l.projectId}`, p);
    }
    if (!own) out.push(p);
  }
  for (const m of machines)
    for (const a of Object.values(m.world.agents)) {
      const project = m.world.worktrees[a.worktree_id]?.project_id;
      const p = project && of.get(`${m.hostId}\n${project}`);
      if (!p) continue;
      p.threads.push([a.name, ...a.recent_prompts.slice(-PROMPTS).map((x) => withoutAddedLine(x.text).slice(0, 200))].join(" "));
      p.at = Math.max(p.at, lastPromptedAt(a), a.status_changed_at ?? 0);
    }
  return out;
}

/** Each project's running lead, asked by the project's name: on its first
 *  machine that's reached and has one, else the first that has one, away. */
export function homeLeads(groups: readonly ProjectGroup[], leads: Record<string, readonly { agentId: string; projectId: string | null }[]>): NamedLead[] {
  return groups.flatMap((g) => {
    const all = g.locations.flatMap((l) => {
      const lead = leads[l.hostId]?.find((x) => x.projectId === l.projectId);
      return lead ? [{ id: g.key, name: g.name, agentId: `${l.hostId}/${lead.agentId}`, ...(l.online ? {} : { away: l.hostName }) }] : [];
    });
    const lead = all.find((x) => !x.away) ?? all[0];
    return lead ? [lead] : [];
  });
}

/** Who and what the box can send to. `away`: the assistant's machine isn't reached. */
export const homeTargets = (projects: readonly HomeProject[], o: { leads?: NamedLead[]; assistant: boolean; away: string | null; connecting: boolean }): QuickTargets => ({
  projects: projects.map((p) => ({ id: p.id, name: p.name, key: null })),
  assistant: o.assistant && !o.away ? "the assistant" : null,
  away: o.away,
  connecting: o.connecting,
  fallback: null,
  leads: o.leads,
});

/** A pasted list, as the assistant is asked to take it: the phone has no Dispatch. */
export const listAsk = (text: string) => `Start a task for each of these, in the project each is for. Ask me about any you can't place.\n\n${text.trim()}`;
