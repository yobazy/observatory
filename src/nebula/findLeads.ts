// Which threads are leads (S77), for the phone and for the serve that counts
// the phone's icon (iconCount.ts): on the desktop a project's lead isn't a
// thread but the project's chat (S29), and the phone shows it the same way.
// The desktop knows its leads from its cards; the phone reads them from the
// machine's `scopes.json` (`lead_roster`, written by the desktop app), the
// top lead from the desktop's prefs (`topLead`), and otherwise by the signs
// the desktop itself falls back on (isLeadThread(), shared): a thread named
// `Lead <project>` (or `Lead`) in the main checkout, or one whose prompts
// open as only a lead's do. Pure, so its tests run under Node.
import type { Agent, Project, Worktree } from "./types";
import { isLeadThread, TOP_LEAD_NAME, TOP_LEAD_OPENING } from "./lead.ts";
import { leadsOf, type LeadEntry } from "./leadChat.ts";

/** One lead as `lead_roster` gives it. */
export interface RosterLead {
  id: string;
  kind: "lead" | "top";
  project: string | null;
  level: number | null;
}

/** The desktop's `topLead` pref: the thread, its model, its pet. */
export interface TopLeadPref {
  agentId: string;
  model?: string;
  pet?: unknown;
}

export interface LeadWorld {
  agents: Record<string, Agent>;
  worktrees: Record<string, Worktree>;
  projects: Record<string, Project>;
}

/** `lead_roster`'s answer, or [] for anything else (an older server). */
export function readRoster(x: unknown): RosterLead[] {
  const list = (x as { leads?: unknown })?.leads;
  if (!Array.isArray(list)) return [];
  return list.flatMap((l): RosterLead[] => {
    if (!l || typeof l.id !== "string" || (l.kind !== "lead" && l.kind !== "top")) return [];
    return [{ id: l.id, kind: l.kind, project: typeof l.project === "string" ? l.project : null, level: typeof l.level === "number" ? l.level : null }];
  });
}

/** `topLead` from the desktop's prefs, if it names a thread. */
export function readTopLead(x: unknown): TopLeadPref | null {
  const t = x as Partial<TopLeadPref> | null | undefined;
  return t && typeof t.agentId === "string" && t.agentId ? { agentId: t.agentId, model: typeof t.model === "string" ? t.model : undefined, pet: t.pet } : null;
}

/** Whether a thread is the top lead by its own signs: named `Lead`, or
 *  started with the top lead's prompt. */
const looksTop = (a: Agent) =>
  a.name.trim().toLowerCase() === TOP_LEAD_NAME.toLowerCase() || (a.recent_prompts ?? []).some((p) => p.text.trimStart().startsWith(TOP_LEAD_OPENING));

/** Every live lead, the top lead first, then projects by name, as the
 *  desktop lists them (leadsOf()). At most one per project: the roster's,
 *  else the one that changed last. */
export function findLeads(w: LeadWorld, o: { roster?: readonly RosterLead[]; top?: TopLeadPref | null } = {}): LeadEntry[] {
  const live = (id: string | undefined): Agent | null => {
    const a = id ? w.agents[id] : undefined;
    return a && !a.archived ? a : null;
  };
  const roster = o.roster ?? [];
  const newest = (xs: Agent[]) => xs.sort((a, b) => b.status_changed_at - a.status_changed_at)[0] ?? null;

  const signs = Object.values(w.agents).filter((a) => {
    if (a.archived) return false;
    const wt = w.worktrees[a.worktree_id];
    return isLeadThread(a, wt, wt ? w.projects[wt.project_id] : undefined);
  });

  const top =
    live(o.top?.agentId) ??
    live(roster.find((r) => r.kind === "top" && live(r.id))?.id) ??
    newest(signs.filter(looksTop));

  const byProject = new Map<string, { agent: Agent; level: number | null; rostered: boolean }>();
  const consider = (a: Agent, level: number | null, rostered: boolean) => {
    if (a.id === top?.id) return;
    const project = w.worktrees[a.worktree_id]?.project_id;
    if (!project || !w.projects[project]) return;
    const had = byProject.get(project);
    const better = !had || (rostered && !had.rostered) || (rostered === had.rostered && a.status_changed_at > had.agent.status_changed_at);
    if (better) byProject.set(project, { agent: a, level, rostered });
  };
  for (const r of roster) {
    const a = r.kind === "lead" ? live(r.id) : null;
    if (a) consider(a, r.level, true);
  }
  for (const a of signs) if (!looksTop(a)) consider(a, null, false);

  const cards: Record<string, { lead: { agentId: string; model: string; level?: number } }> = {};
  for (const [project, l] of byProject)
    cards[project] = { lead: { agentId: l.agent.id, model: l.agent.model ?? "", ...(l.level !== null ? { level: l.level } : {}) } };
  const topLead = top ? { agentId: top.id, model: top.model ?? o.top?.model ?? "", pet: o.top?.agentId === top.id ? o.top.pet : undefined } : null;
  return leadsOf(cards, topLead, w.agents, w.projects);
}

/** The leads' thread ids, which the home's lists leave out. */
export const leadIdsOf = (leads: readonly LeadEntry[]) => new Set(leads.map((l) => l.agentId));
