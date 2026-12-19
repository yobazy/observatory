// Run free and Reviewer approves (permissions.rs, permission_judge.rs): which
// projects' threads skip permission prompts or have a judge answer them, as
// the Rust side wants them, from the project cards and the app's default. Its
// value imports (cards.ts, lead.ts) are app-free, so the tests load it in
// Node; permissionsRunner.ts hands the result over whenever it changes.
import { PERMISSION_LABELS, projectPermissions, type Cards, type PermissionLevel, type ProjectCard } from "./cards.ts";
import { leadIds } from "./lead.ts";
import type { Project } from "./types";

/** cards.ts's key for a plain folder that's Home: `folder:<path>`. */
const FOLDER = "folder:";

export interface PermissionRule {
  /** The project's main checkout (or Home's folder). */
  root: string;
  /** Ask me only for a project inside another's folder, so its threads
   *  aren't taken for the outer one's (the innermost project decides). */
  level: "free" | "review" | "ask";
  /** On Reviewer approves, the lead that decides its deletes (S156). */
  lead?: string;
}

export interface PermissionSync {
  projects: PermissionRule[];
  /** Leads' agent ids: their own guard decides for them. */
  skip: string[];
}

/** The projects on Run free or Reviewer approves, each by its own card or
 *  else the app's default (`global`, Settings), the Ask me ones inside
 *  their folders, and the leads to leave alone, sorted so the same cards
 *  always give the same answer (and nothing is rewritten for nothing). */
export function permissionSync(
  cards: Cards,
  projects: Record<string, Pick<Project, "repo_path">>,
  top?: { agentId: string } | null,
  global?: unknown,
): PermissionSync {
  const levels = new Map<string, PermissionRule["level"]>();
  const deciders = new Map<string, string>();
  const asks = new Set<string>();
  // Every project, with a card or not, and Home's plain folder.
  const keys = new Set([...Object.keys(projects), ...Object.keys(cards).filter((k) => k.startsWith(FOLDER))]);
  for (const key of keys) {
    const { level } = projectPermissions(cards[key], global);
    const root = key.startsWith(FOLDER) ? key.slice(FOLDER.length) : projects[key]?.repo_path;
    if (!root) continue;
    if (level !== "free" && level !== "review") {
      asks.add(root);
      continue;
    }
    // Two cards on one folder: the stricter level wins.
    if (levels.get(root) !== "review") levels.set(root, level);
    const decides = cards[key]?.leadDecides;
    if (level === "review" && decides) deciders.set(root, decides);
  }
  // An Ask me project in a looser one's folder, or on the same folder: named.
  const inside = (root: string, outer: string) => root === outer || root.startsWith(outer.endsWith("/") ? outer : `${outer}/`);
  for (const root of asks) if ([...levels.keys()].some((outer) => inside(root, outer))) levels.set(root, "ask");
  return {
    projects: [...levels.keys()].sort().map((root) => {
      const lead = levels.get(root) === "review" ? deciders.get(root) : undefined;
      return { root, level: levels.get(root)!, ...(lead ? { lead } : {}) };
    }),
    skip: [...leadIds(cards, top)].sort(),
  };
}

/** "Run free · this project", or "Ask me · default" when the card follows
 *  the app's default: a project's level in words, as the phone says it. */
export function permissionWords(card: Pick<ProjectCard, "permissions"> | null | undefined, global: unknown): string {
  const { level, from } = projectPermissions(card, global);
  return `${PERMISSION_LABELS[level]} · ${from === "global" ? "default" : "this project"}`;
}

/** A project just added, with the level picked in Add project as its own:
 *  its saved card when it has one (a project added again), else `draft`. */
export function addedCard(saved: ProjectCard | null, draft: ProjectCard, level: PermissionLevel): ProjectCard {
  return { ...(saved ?? draft), permissions: level };
}

/** A project (or Home's folder) that sets Ask me or Reviewer approves on its
 *  own, which a Run free default wouldn't reach. */
export interface OwnLevel {
  key: string;
  name: string;
  level: PermissionLevel;
}

/** The projects that keep Ask me or Reviewer approves of their own, in
 *  `projects`' order, then Home's plain folder. */
export function ownStricter(cards: Cards, projects: { id: string; name: string }[]): OwnLevel[] {
  const own = (key: string, name: string): OwnLevel[] => {
    const { level, from } = projectPermissions(cards[key], undefined);
    return from === "project" && level !== "free" ? [{ key, name, level }] : [];
  };
  const home = Object.keys(cards).find((k) => k.startsWith(FOLDER) && cards[k].isHome);
  return [...projects.flatMap((p) => own(p.id, p.name)), ...(home ? own(home, "Home's folder") : [])];
}

/** The cards once the default goes to Run free: with `tick` ("Switch these
 *  to Run free too"), each of `own` loses its level and follows the
 *  default; without it, they're as they were. Only changed cards are in it. */
export function switchedToDefault(cards: Cards, own: OwnLevel[], tick: boolean): Cards {
  if (!tick) return {};
  const out: Cards = {};
  for (const o of own) {
    if (!cards[o.key]) continue;
    const { permissions: _gone, ...rest } = cards[o.key];
    out[o.key] = rest;
  }
  return out;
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
  /** "judge", "rule", "lead", "lead-failed", "timeout" or "error". */
  by: string;
  /** The lead it went to, by agent id. */
  lead?: string;
  reason: string;
  ms: number;
  cost_usd?: number;
}

/** How permission_judge.rs starts its reason for a call it kept from the lead. */
const NOT_A_LEADS = "not a lead's: ";

/** A decision in words for the card's list: what happened, and why. */
export function decisionWords(d: PermissionDecision): { verdict: string; why: string } {
  const verdict = d.verdict === "allow" ? "Allowed" : d.verdict === "deny" ? "Refused" : "Asked you";
  const cost = d.cost_usd != null ? `, $${d.cost_usd.toFixed(3)}` : "";
  const took = d.ms > 0 ? ` (${(d.ms / 1000).toFixed(1)} s${cost})` : "";
  let why: string;
  if (d.by === "rule" && d.reason.startsWith(NOT_A_LEADS)) why = `Yours, not the lead's: ${d.reason.slice(NOT_A_LEADS.length)}`;
  else if (d.by === "rule") why = `Off limits: ${d.reason}`;
  else if (d.by === "lead") why = `Lead: ${d.reason || "no reason given"}${took}`;
  else if (d.by === "lead-failed") why = `The lead couldn't decide: ${d.reason}${took}`;
  else if (d.by === "timeout") why = `The judge was too slow${took}`;
  else if (d.by === "error") why = `The judge failed: ${d.reason}`;
  else why = `${d.reason || "No reason given"}${took}`;
  return { verdict, why };
}
