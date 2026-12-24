// Work in motion on the Matrix (S112): what's already moving beside what to
// start. A started idea stays on the Matrix while its thread is live (not
// archived, its PR not merged); a live thread that never came from an idea
// counts too, with RICE fields of its own kept by thread id. For these,
// Effort is what's left of your time (answering, reviewing, trying it),
// kept as `left` beside an idea's own estimate, so the score reads as value
// per remaining effort. What a thread wants of you is the Inbox's rule
// (inboxFeed.ts needsYou). The order puts what needs you first. Pure, so its
// tests run under Node; riceMotionState.ts reads the app.
import type { AgentStatus } from "./types";
import type { Idea } from "./ideaList.ts";
import { needsYou } from "./inboxFeed.ts";
import { accepted, deadlineFactor, scoreFrom, withField, type Field, type Rice, type Score } from "./rice.ts";

/** Where a thread in motion stands, most pressing first. `review`: done
 *  with its PR open. `followup`: flagged to follow up. `idle`: a started
 *  idea's thread that's done or stopped with nothing open; a thread with no
 *  idea isn't in motion then. */
export type Motion = "waiting" | "unread" | "review" | "followup" | "working" | "idle";

export const MOTION_LABEL: Record<Motion, string> = {
  waiting: "waiting on you",
  unread: "finished, unread",
  review: "PR open",
  followup: "to follow up",
  working: "working",
  idle: "quiet",
};

/** Waiting on you, then the rest of what needs you, then working, then quiet. */
const TIER: Record<Motion, number> = { waiting: 0, unread: 1, review: 1, followup: 1, working: 2, idle: 3 };

/** Whether it's something you're asked to do now. */
export const needsYouNow = (m: Motion) => TIER[m] <= 1;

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
  /** As the app shows it (holds.ts has had its say). */
  status: AgentStatus;
  unseen: boolean;
  archived: boolean;
  /** Its last status change, ms. */
  since: number;
  /** When it was archived, ms; 0 when it isn't. */
  archivedAt?: number;
  /** It's been asked something: a fresh thread with no prompt isn't working. */
  prompted?: boolean;
  /** Flagged to follow up (prefs.followUps). */
  followUp?: boolean;
  /** Its branch's PR, on the newest live thread of the branch only. */
  pr?: MotionPr | null;
  /** Its branch's PR merged. */
  merged?: boolean;
}

/** Where a thread stands, or null when it isn't in motion: archived, its PR
 *  merged, or (unless it's a started idea's) done or stopped with nothing
 *  wanted of you and no PR open. */
export function motionOf(t: MotionThread, started: boolean): Motion | null {
  if (t.archived || t.merged || t.pr?.state === "merged") return null;
  const need = needsYou(t, t.followUp);
  if (need === "waiting" || need === "unread") return need;
  if (t.status === "running" || (t.status === "fresh" && t.prompted)) return "working";
  if (t.pr && (t.pr.state === "open" || t.pr.state === "draft")) return "review";
  if (need === "followup") return "followup";
  return started ? "idle" : null;
}

/** The thread each branch's PR belongs to: its newest live one (by its
 *  last change), so a PR isn't counted once per thread on the branch. */
export function prOwners(threads: readonly { id: string; worktree_id: string; archived: boolean; status_changed_at: number }[]): Map<string, string> {
  const newest = new Map<string, { id: string; at: number }>();
  for (const t of threads) {
    const n = newest.get(t.worktree_id);
    if (!t.archived && (!n || t.status_changed_at > n.at)) newest.set(t.worktree_id, { id: t.id, at: t.status_changed_at });
  }
  return new Map([...newest].map(([wt, n]) => [wt, n.id]));
}

/** A thread's own RICE fields are kept under its id (prefs.threadRice);
 *  rows and suggestions name it with this key, ideas by their own id. */
export const threadKey = (id: string) => `t:${id}`;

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
  /** What's stored: the idea's `rice`, or the thread's own. */
  rice: Rice | undefined;
  /** The fields it's scored by: Effort is `left`, else the idea's estimate. */
  fields: Rice | undefined;
  /** Effort is the idea's estimate until its effort left is set: dashed. */
  leftInherited: boolean;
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

/** A started idea counts while its thread wants something or works, or it
 *  changed (or was archived) within this long; older ones, many of them
 *  from before S112, stay off. */
export const RECENT_MS = 14 * 86_400_000;

export interface MotionInput {
  ideas: readonly Idea[];
  /** Every thread but the leads' and the assistant's. */
  threads: readonly MotionThread[];
  /** Threads' own scores, by thread id. */
  threadRice?: Record<string, Rice>;
  projectReach?: Record<string, number>;
  today: string;
  now: number;
}

/** The fields in motion: Effort is `left`, else (for an idea) its estimate. */
export function motionFields(rice: Rice | undefined, fromIdea: boolean): { fields: Rice | undefined; leftInherited: boolean } {
  if (!rice) return { fields: undefined, leftInherited: false };
  const left = rice.left ?? (fromIdea ? rice.effort : undefined);
  const fields: Rice = { ...rice, effort: left };
  delete fields.left;
  if (left === undefined) delete fields.effort;
  return { fields, leftInherited: rice.left === undefined && left !== undefined };
}

/** What's in motion, in order (`motionOrder`), and the started ideas that
 *  have landed. A started idea speaks for its thread, done or not: the
 *  thread isn't listed again. An idea started through Dispatch, or whose
 *  thread isn't here (another machine's, not landed yet), shows in neither. */
export function inMotion(i: MotionInput): { items: MotionItem[]; landed: Landed[] } {
  const byId = new Map(i.threads.map((t) => [t.id, t]));
  const items: MotionItem[] = [];
  const landed: Landed[] = [];
  const claimed = new Set<string>();
  const recent = (at: number) => i.now - at < RECENT_MS;
  const item = (idea: Idea | null, t: MotionThread, motion: Motion): MotionItem => {
    const rice = idea ? idea.rice : i.threadRice?.[t.id];
    const project = idea ? idea.project : t.project;
    const { fields, leftInherited } = motionFields(rice, !!idea);
    const time = idea ? deadlineFactor(idea.deadline, i.today) : { factor: 1 as const, why: null };
    const score = scoreFrom({ project, rice: fields }, i.projectReach, time);
    return { key: idea ? idea.id : threadKey(t.id), idea, thread: t, text: idea ? idea.text : t.name, project, motion, rice, fields, leftInherited, score: score && { ...score, remaining: true } };
  };
  for (const idea of i.ideas) {
    const t = idea.startedAs ? byId.get(idea.startedAs) : undefined;
    if (!t) continue;
    claimed.add(t.id);
    if (idea.doneAt) continue;
    const motion = motionOf(t, true);
    if (!motion) {
      if (recent(t.archived ? t.archivedAt || t.since : t.since)) landed.push({ idea, thread: t, why: t.archived ? "archived" : "merged" });
    } else if (motion !== "idle" || recent(t.since)) items.push(item(idea, t, motion));
  }
  for (const t of i.threads) {
    if (claimed.has(t.id)) continue;
    const motion = motionOf(t, false);
    if (motion) items.push(item(null, t, motion));
  }
  return { items: items.sort(motionOrder), landed };
}

/** What needs you first (waiting on you, then finished unread, a PR to
 *  review or a follow-up, then working, then quiet), then the best score
 *  (unscored after), then the longest waiting where it needs you, else
 *  what moved last. */
export function motionOrder(a: MotionItem, b: MotionItem): number {
  const tier = TIER[a.motion] - TIER[b.motion];
  if (tier) return tier;
  const sa = a.score?.score ?? -1;
  const sb = b.score?.score ?? -1;
  if (sa !== sb) return sb - sa;
  const since = needsYouNow(a.motion) ? a.thread.since - b.thread.since : b.thread.since - a.thread.since;
  return since || a.key.localeCompare(b.key);
}

/** In motion as the list shows it: what's scored and what needs you, the
 *  rest (unscored, working or quiet) folded under one line. Past `room`, the
 *  unscored ones that need you fold too: the Inbox has them all, and here
 *  they'd push Do next off the page. */
export function foldMotion(items: readonly MotionItem[], room = Infinity): { shown: MotionItem[]; folded: MotionItem[] } {
  const shown: MotionItem[] = [];
  const folded: MotionItem[] = [];
  for (const m of items) (m.score || (needsYouNow(m.motion) && shown.length < room) ? shown : folded).push(m);
  return { shown, folded };
}

/** "+8 need you · 3 working · 1 quiet", for the folded line. */
export function foldedLine(folded: readonly MotionItem[]): string {
  const needs = folded.filter((m) => needsYouNow(m.motion)).length;
  const working = folded.filter((m) => m.motion === "working").length;
  const quiet = folded.length - working - needs;
  return `+${[needs && `${needs} need${needs === 1 ? "s" : ""} you`, working && `${working} working`, quiet && `${quiet} quiet`].filter(Boolean).join(" · ")}`;
}

/** In motion per project (repo path; null is Unsorted): how many, how many
 *  of each state, and the best score. */
export function motionByProject(items: readonly MotionItem[]): Map<string | null, { count: number; best: number | null; by: Partial<Record<Motion, number>> }> {
  const out = new Map<string | null, { count: number; best: number | null; by: Partial<Record<Motion, number>> }>();
  for (const m of items) {
    const at = out.get(m.project) ?? { count: 0, best: null, by: {} };
    const s = m.score?.score;
    out.set(m.project, {
      count: at.count + 1,
      best: s === undefined ? at.best : Math.max(at.best ?? s, s),
      by: { ...at.by, [m.motion]: (at.by[m.motion] ?? 0) + 1 },
    });
  }
  return out;
}

/** From this many in motion in a project, Do next says so on its ideas. */
export const WIP_LIMIT = 3;

/** "3 already moving on plantwise", once a project has WIP_LIMIT or more in motion. */
export function wipNote(moving: number, project: string): string | null {
  return moving >= WIP_LIMIT ? `${moving} already moving on ${project}` : null;
}

/** Threads' scores with those of threads gone dropped (prune.ts); an
 *  archived thread keeps its own, as the other per-thread prefs do. */
export function liveThreadRice(rec: Record<string, Rice> | undefined, agents: Record<string, unknown>): Record<string, Rice> | undefined {
  return rec && Object.fromEntries(Object.entries(rec).filter(([id]) => id in agents));
}

/** One field of work in motion set by hand: Effort goes to `left`, leaving
 *  an idea's estimate as it was; the rest as rice.ts's withField. */
export function withMotionField(rice: Rice | undefined, field: Field, value: number | undefined): Rice {
  if (field !== "effort") return withField(rice, field, value);
  const next: Rice = { ...rice, left: value };
  delete next.suggested;
  if (value === undefined) delete next.left;
  return next;
}

/** One field of a thread's score set by hand; the record left empty is dropped. */
export function withThreadField(rec: Record<string, Rice> | undefined, id: string, field: Field, value: number | undefined): Record<string, Rice> {
  const next = { ...rec, [id]: withMotionField(rec?.[id], field, value) };
  if (!Object.keys(next[id]).length) delete next[id];
  return next;
}

/** Threads' suggested scores, kept as they are. */
export function acceptThreads(rec: Record<string, Rice> | undefined, ids: readonly string[]): Record<string, Rice> {
  const next = { ...rec };
  for (const id of ids) if (next[id]) next[id] = accepted(next[id])!;
  return next;
}
