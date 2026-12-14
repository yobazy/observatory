// Work in motion on the Matrix (S112): what's already moving beside what to
// start. A started idea stays on the Matrix while its thread is live (not
// archived, its PR not merged); a live thread that never came from an idea
// counts too, with RICE fields of its own kept by thread id. For these,
// Effort is what's left of your time (answering, reviewing, trying it), so
// the score reads as value per remaining effort. The order puts what needs
// you first. Pure, so its tests run under Node; riceMotionState.ts reads the app.
import type { AgentStatus } from "./types";
import type { Idea } from "./ideaList.ts";
import { accepted, deadlineFactor, scoreFrom, withField, type Field, type Rice, type Score } from "./rice.ts";

/** Where a thread in motion stands, most pressing first. `review`: finished
 *  and read with its PR open. `idle`: a started idea's thread that's done
 *  or stopped with nothing open; a thread with no idea isn't in motion then. */
export type Motion = "waiting" | "unread" | "review" | "working" | "idle";

export const MOTION_LABEL: Record<Motion, string> = {
  waiting: "waiting on you",
  unread: "finished, unread",
  review: "PR open",
  working: "working",
  idle: "quiet",
};

/** Waiting on you, then finished unread or a PR to review, then working, then quiet. */
const TIER: Record<Motion, number> = { waiting: 0, unread: 1, review: 1, working: 2, idle: 3 };

/** What the Matrix reads of a PR. */
export interface MotionPr {
  number: number;
  state: "open" | "draft" | "merged" | "closed";
  checks: "passing" | "failing" | "pending" | "none";
}

/** A thread as the Matrix reads it (riceMotionState.ts builds these from the store). */
export interface MotionThread {
  id: string;
  name: string;
  /** Its project's repo path, as ideas name projects; null when it has none. */
  project: string | null;
  status: AgentStatus;
  unseen: boolean;
  archived: boolean;
  /** Its last status change, ms. */
  since: number;
  /** What it was first asked, for Suggest scores. */
  prompt?: string | null;
  pr?: MotionPr | null;
  /** Stopped at a usage limit (limits.ts): waiting on you. */
  held?: boolean;
  /** Back at its prompt while the daemon still says running (stallWatch.ts): finished. */
  stalled?: boolean;
}

/** Where a thread stands, or null when it isn't in motion: archived, its PR
 *  merged, or (unless it's a started idea's) done or stopped with no PR open. */
export function motionOf(t: MotionThread, started: boolean): Motion | null {
  if (t.archived || t.pr?.state === "merged") return null;
  const status = t.held ? "needs_feedback" : t.stalled && t.status === "running" ? "finished" : t.status;
  if (status === "needs_feedback") return "waiting";
  if (status === "finished" && t.unseen) return "unread";
  if (status === "running" || status === "fresh") return "working";
  if (t.pr && (t.pr.state === "open" || t.pr.state === "draft")) return "review";
  return started ? "idle" : null;
}

/** A thread's own RICE fields are kept under its id (prefs.threadRice);
 *  rows and suggestions name it with this key, ideas by their own id. */
export const threadKey = (id: string) => `t:${id}`;
export const threadIdOf = (key: string) => (key.startsWith("t:") ? key.slice(2) : null);

export interface MotionItem {
  /** The idea's id, or threadKey(thread id). */
  key: string;
  /** The started idea, or null for a thread that didn't come from one. */
  idea: Idea | null;
  thread: MotionThread;
  /** The idea's words, else the thread's name. */
  text: string;
  /** A repo path; null is Unsorted. */
  project: string | null;
  motion: Motion;
  rice: Rice | undefined;
  /** Value for the effort left; null while unscored. */
  score: Score | null;
}

/** A started idea whose thread moved on: archived, or its PR merged. Not
 *  marked done on its own; the Matrix offers it. */
export interface Landed {
  idea: Idea;
  thread: MotionThread;
  why: "archived" | "merged";
}

export interface MotionInput {
  ideas: readonly Idea[];
  /** Every thread but the leads' and the assistant's. */
  threads: readonly MotionThread[];
  /** Threads' own scores, by thread id. */
  threadRice?: Record<string, Rice>;
  projectReach?: Record<string, number>;
  today: string;
}

/** What's in motion, in order (`motionOrder`), and the started ideas that
 *  have landed. A started idea speaks for its thread: the thread isn't
 *  listed again. An idea started through Dispatch, or whose thread isn't
 *  here (another machine's, not landed yet), shows in neither. */
export function inMotion(i: MotionInput): { items: MotionItem[]; landed: Landed[] } {
  const byId = new Map(i.threads.map((t) => [t.id, t]));
  const items: MotionItem[] = [];
  const landed: Landed[] = [];
  const claimed = new Set<string>();
  for (const idea of i.ideas) {
    if (idea.doneAt || !idea.startedAs) continue;
    const t = byId.get(idea.startedAs);
    if (!t) continue;
    claimed.add(t.id);
    const motion = motionOf(t, true);
    if (!motion) {
      landed.push({ idea, thread: t, why: t.archived ? "archived" : "merged" });
      continue;
    }
    const score = scoreFrom(idea, i.projectReach, deadlineFactor(idea.deadline, i.today));
    items.push({ key: idea.id, idea, thread: t, text: idea.text, project: idea.project, motion, rice: idea.rice, score: score && { ...score, remaining: true } });
  }
  for (const t of i.threads) {
    if (claimed.has(t.id)) continue;
    const motion = motionOf(t, false);
    if (!motion) continue;
    const rice = i.threadRice?.[t.id];
    const score = scoreFrom({ project: t.project, rice }, i.projectReach, { factor: 1, why: null });
    items.push({ key: threadKey(t.id), idea: null, thread: t, text: t.name, project: t.project, motion, rice, score: score && { ...score, remaining: true } });
  }
  return { items: items.sort(motionOrder), landed };
}

/** What needs you first (waiting on you, then finished unread or a PR to
 *  review, then working, then quiet), then the best score (unscored after),
 *  then the longest waiting where it's waiting on you, else what moved last. */
export function motionOrder(a: MotionItem, b: MotionItem): number {
  const tier = TIER[a.motion] - TIER[b.motion];
  if (tier) return tier;
  const sa = a.score?.score ?? -1;
  const sb = b.score?.score ?? -1;
  if (sa !== sb) return sb - sa;
  const since = TIER[a.motion] <= 1 ? a.thread.since - b.thread.since : b.thread.since - a.thread.since;
  return since || a.key.localeCompare(b.key);
}

/** In motion per project (repo path; null is Unsorted): how many, and their
 *  scores summed. */
export function motionByProject(items: readonly MotionItem[]): Map<string | null, { count: number; value: number }> {
  const out = new Map<string | null, { count: number; value: number }>();
  for (const m of items) {
    const at = out.get(m.project) ?? { count: 0, value: 0 };
    out.set(m.project, { count: at.count + 1, value: at.value + (m.score?.score ?? 0) });
  }
  return out;
}

/** From this many in motion in a project, Do next says so on its ideas. */
export const WIP_LIMIT = 3;

/** "3 already moving on plantwise", once a project has WIP_LIMIT or more in motion. */
export function wipNote(moving: number, project: string): string | null {
  return moving >= WIP_LIMIT ? `${moving} already moving on ${project}` : null;
}

/** Threads' scores with those of threads archived or gone dropped (prune.ts). */
export function liveThreadRice(rec: Record<string, Rice> | undefined, agents: Record<string, { archived: boolean }>): Record<string, Rice> | undefined {
  return rec && Object.fromEntries(Object.entries(rec).filter(([id]) => agents[id] && !agents[id].archived));
}

/** One field of a thread's score set by hand; the record left empty is dropped. */
export function withThreadField(rec: Record<string, Rice> | undefined, id: string, field: Field, value: number | undefined): Record<string, Rice> {
  const next = { ...rec, [id]: withField(rec?.[id], field, value) };
  if (!Object.keys(next[id]).length) delete next[id];
  return next;
}

/** Threads' suggested scores, kept as they are. */
export function acceptThreads(rec: Record<string, Rice> | undefined, ids: readonly string[]): Record<string, Rice> {
  const next = { ...rec };
  for (const id of ids) if (next[id]) next[id] = accepted(next[id])!;
  return next;
}
