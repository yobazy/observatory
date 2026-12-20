// The project's worktrees as a lead's REMOVE sees them (decide() in
// leadActions.ts). Value imports name their .ts files: tests load it in Node.
import { holdsPrWork } from "./autoclean.ts";
import { worktreeName } from "./branches.ts";
import type { AgentStatus } from "./types";

/** What decide() knows of a worktree: whether it's the main checkout, the
 *  app's own record says the commit it's at is in main or was merged by its
 *  PR (when it doesn't, GitHub is asked: leadLanded.ts), it has no uncommitted changes (undefined: unknown), and a thread
 *  is working in it. */
export interface WorktreeFacts {
  main: boolean;
  merged: boolean;
  clean: boolean | undefined;
  busy: boolean;
  /** Its folder, without a slash at the end. */
  path?: string;
  /** Another worktree goes by the same name. */
  shared?: boolean;
}

const bare = (path: string) => path.replace(/(.)\/+$/, "$1");

/** What decide() knows of a project's worktrees, keyed by the name a lead
 *  writes after REMOVE (worktreeName): a detached checkout goes by its
 *  folder's. A second one of
 *  the same name is keyed by its path, the only thing that tells them apart. */
export function worktreeFacts(
  s: {
    worktrees: Record<string, { id: string; project_id: string; path: string; branch: string; is_main: boolean }>;
    prs: Record<string, { kind: string; pr?: { state: string; headOid: string; rebasedHead?: string } } | undefined>;
    git: Record<string, { error: string } | { staged: number; unstaged: number; untracked: number; conflicted: number; baseAhead: number | null; head?: string | null } | undefined>;
    agents: Record<string, { worktree_id: string; archived: boolean; status: AgentStatus }>;
  },
  projectId: string,
): Record<string, WorktreeFacts> {
  const out: Record<string, WorktreeFacts> = {};
  for (const w of Object.values(s.worktrees)) {
    if (w.project_id !== projectId) continue;
    const p = s.prs[w.id];
    const g = s.git[w.id];
    const status = g && !("error" in g) ? g : null;
    const name = worktreeName(w);
    const path = bare(w.path);
    const twin = out[name];
    if (twin) twin.shared = true;
    out[twin ? path : name] = {
      main: w.is_main,
      merged: (p?.kind === "found" && p.pr?.state === "merged" && holdsPrWork(p.pr, status?.head)) || status?.baseAhead === 0,
      clean: status ? status.staged + status.unstaged + status.untracked + status.conflicted === 0 : undefined,
      busy: Object.values(s.agents).some((a) => a.worktree_id === w.id && !a.archived && ["fresh", "running", "needs_feedback"].includes(a.status)),
      path,
    };
  }
  return out;
}

/** The worktree a REMOVE names, by its name or its folder's full path, with
 *  the name to call it by; or why it names none. */
export function findWorktree(given: string, all: Record<string, WorktreeFacts>): { name: string; facts: WorktreeFacts } | string {
  if (!/^~?\//.test(given)) {
    const facts = all[given];
    if (!facts) return `no worktree on ${given} in this project`;
    return facts.shared ? `two worktrees go by ${given}; give the path of the one you mean` : { name: given, facts };
  }
  if (given.startsWith("~")) return "write the worktree's path in full, from /";
  if (given.split("/").includes("..")) return "write the worktree's path in full, without ..";
  const path = bare(given);
  // The deepest first: worktrees can sit inside the main checkout.
  const holding = Object.entries(all)
    .filter(([, w]) => w.path && (path === w.path || path.startsWith(`${w.path}/`)))
    .sort(([, a], [, b]) => b.path!.length - a.path!.length)[0];
  if (!holding) return `no worktree at ${path} in this project`;
  const [key, facts] = holding;
  const name = key.startsWith("/") ? (key.split("/").pop() ?? key) : key;
  if (facts.path === path) return { name, facts };
  return facts.main ? `no worktree at ${path} in this project` : `that's a folder inside ${name}'s worktree, not the worktree; REMOVE ${name}`;
}
