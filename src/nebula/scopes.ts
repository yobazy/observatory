// Every thread kept to its project (S32): each live agent's limits, as the
// Rust guard (scope_guard.rs) reads them from scopes.json. Pure, so the tests
// load it in Node; scopesRunner.ts hands the result over whenever it changes.
import type { Cards } from "./cards";
import { levelOf, type LeadLevel } from "./leadLevel.ts";
import type { Agent, Project, Worktree } from "./types";

export type ScopeKind = "task" | "lead" | "top";

/** One agent's entry, as `Scope` in scope_guard.rs takes it. */
export interface ScopeEntry {
  id: string;
  /** Its title, so the guard can place `nebula ask <name>`. */
  name: string;
  kind: ScopeKind;
  project: string;
  projectName: string;
  /** Its project's folders (and your notes folder, for a lead). */
  roots: string[];
  worktree: string;
  worktreePath: string;
  /** Its project lead's level (its own, for a lead); null with no lead,
   *  and for the top lead. */
  level: LeadLevel | null;
  /** A lead's notes file. */
  notes: string | null;
  /** False when its card's "Keep threads to this project" is off. */
  guarded: boolean;
}

export interface ScopeSync {
  scopes: { agents: ScopeEntry[] };
  /** Every worktree folder, for the hook to go into. */
  worktrees: string[];
}

export interface ScopeInput {
  agents: Record<string, Pick<Agent, "id" | "name" | "worktree_id" | "archived">>;
  worktrees: Record<string, Pick<Worktree, "id" | "project_id" | "path">>;
  projects: Record<string, Pick<Project, "id" | "name" | "repo_path">>;
  cards: Cards;
  top?: { agentId: string; notes: string } | null;
  /** Your notes folder, which leads may read. */
  notesFolder?: string | null;
}

const trim = (p: string) => p.replace(/\/+$/, "");

/** The folders a project is in: its repo, every worktree, and the folder
 *  its worktrees sit in when that's named for the repo. */
export function projectRoots(projectId: string, s: Pick<ScopeInput, "projects" | "worktrees">): string[] {
  const repo = s.projects[projectId]?.repo_path ? trim(s.projects[projectId].repo_path) : "";
  if (!repo) return [];
  const base = repo.split("/").pop() ?? "";
  const out = new Set([repo]);
  for (const w of Object.values(s.worktrees)) {
    if (w.project_id !== projectId) continue;
    const path = trim(w.path);
    out.add(path);
    const parent = path.slice(0, path.lastIndexOf("/"));
    const name = parent.split("/").pop() ?? "";
    if (base && name.startsWith(base) && parent !== repo) out.add(parent);
  }
  return [...out];
}

/** One entry per live agent, and every worktree, sorted so the same state
 *  always gives the same file (and nothing is rewritten for nothing). */
export function scopeSync(s: ScopeInput): ScopeSync {
  const roots = new Map<string, string[]>();
  const agents: ScopeEntry[] = [];
  for (const a of Object.values(s.agents)) {
    if (a.archived) continue;
    const w = s.worktrees[a.worktree_id];
    const project = w && s.projects[w.project_id];
    if (!w || !project) continue;
    const card = s.cards[project.id];
    const lead = card?.lead;
    const kind: ScopeKind = s.top?.agentId === a.id ? "top" : lead?.agentId === a.id ? "lead" : "task";
    if (!roots.has(project.id)) roots.set(project.id, projectRoots(project.id, s));
    const own = roots.get(project.id)!;
    const notes = kind === "top" ? s.top!.notes : kind === "lead" ? lead!.notes : null;
    agents.push({
      id: a.id,
      name: a.name,
      kind,
      project: project.id,
      projectName: project.name,
      roots: kind !== "task" && s.notesFolder ? [...own, trim(s.notesFolder)] : own,
      worktree: w.id,
      worktreePath: trim(w.path),
      level: kind !== "top" && lead ? levelOf(lead) : null,
      notes,
      guarded: kind !== "task" || card?.scopeOff !== true,
    });
  }
  agents.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const worktrees = [...new Set(Object.values(s.worktrees).map((w) => trim(w.path)))].sort();
  return { scopes: { agents }, worktrees };
}
