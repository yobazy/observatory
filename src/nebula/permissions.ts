// Run free and Reviewer approves (permissions.rs, permission_judge.rs): which
// projects' threads skip permission prompts or have a judge answer them, as
// the Rust side wants them, from the project cards and the app's default. Its
// value imports (cards.ts, lead.ts) are app-free, so the tests load it in
// Node; permissionsRunner.ts hands the result over whenever it changes.
import { projectPermissions, type Cards } from "./cards.ts";
import { leadIds } from "./lead.ts";
import type { Project } from "./types";

/** cards.ts's key for a plain folder that's Home: `folder:<path>`. */
const FOLDER = "folder:";

export interface PermissionRule {
  /** The project's main checkout (or Home's folder). */
  root: string;
  level: "free" | "review";
}

export interface PermissionSync {
  projects: PermissionRule[];
  /** Leads' agent ids: their own guard decides for them. */
  skip: string[];
}

/** The projects on Run free or Reviewer approves, each by its own card or
 *  else the app's default (`global`, Settings), and the leads to leave
 *  alone, sorted so the same cards always give the same answer (and nothing
 *  is rewritten for nothing). */
export function permissionSync(
  cards: Cards,
  projects: Record<string, Pick<Project, "repo_path">>,
  top?: { agentId: string } | null,
  global?: unknown,
): PermissionSync {
  const levels = new Map<string, PermissionRule["level"]>();
  // Every project, with a card or not, and Home's plain folder.
  const keys = new Set([...Object.keys(projects), ...Object.keys(cards).filter((k) => k.startsWith(FOLDER))]);
  for (const key of keys) {
    const { level } = projectPermissions(cards[key], global);
    if (level !== "free" && level !== "review") continue;
    const root = key.startsWith(FOLDER) ? key.slice(FOLDER.length) : projects[key]?.repo_path;
    // Two cards on one folder: the stricter level wins.
    if (root && levels.get(root) !== "review") levels.set(root, level);
  }
  return {
    projects: [...levels.keys()].sort().map((root) => ({ root, level: levels.get(root)! })),
    skip: [...leadIds(cards, top)].sort(),
  };
}

/** One of the reviewer's decisions, as permission_judge.rs logs it. */
export interface PermissionDecision {
  /** Unix milliseconds. */
  at: number;
  project: string;
  cwd: string;
  agent: string;
  session: string;
  tool: string;
  call: string;
  verdict: "allow" | "deny" | "ask";
  /** "judge", "rule", "timeout" or "error". */
  by: string;
  reason: string;
  ms: number;
  cost_usd?: number;
}

/** A decision in words for the card's list: what happened, and why. */
export function decisionWords(d: PermissionDecision): { verdict: string; why: string } {
  const verdict = d.verdict === "allow" ? "Allowed" : d.verdict === "deny" ? "Refused" : "Asked you";
  const cost = d.cost_usd != null ? `, $${d.cost_usd.toFixed(3)}` : "";
  const took = d.ms > 0 ? ` (${(d.ms / 1000).toFixed(1)} s${cost})` : "";
  let why: string;
  if (d.by === "rule") why = `Off limits: ${d.reason}`;
  else if (d.by === "timeout") why = `The judge was too slow${took}`;
  else if (d.by === "error") why = `The judge failed: ${d.reason}`;
  else why = `${d.reason || "No reason given"}${took}`;
  return { verdict, why };
}
