// Tasks (S96), as Claude Duet's Tasks page: every thread on every machine as
// a task, by where it stands. Working: running (or starting). Ready for you:
// what Decisions shows (waiting.ts, so the two agree), a thread waiting on a
// prompt, or one finished and not read. Stopped: ended, cut off, or at a
// usage limit (S85's card says when it goes on). Resolved: finished and
// read, or archived in the last day. Up next: the best-scored ideas on the
// Matrix (rice.ts). Leads' threads are their projects' chats and the
// assistant's is the chat (S97), so neither is a task. The rules follow
// stages.ts (S92) where they agree: waiting on you or finished unread is
// what needs you, and a usage limit is the thread's, not the daemon's
// status. Pure, so its tests run under Node; the phone imports it.
import type { Agent, Project } from "./types";
import { rowOf, type HostThread, type ThreadMachine } from "./projectThreads.ts";
import { rank, type Score } from "./rice.ts";
import type { Idea } from "./ideaList.ts";
import { isAssistant } from "./assistant.ts";

export type TaskState = "working" | "ready" | "stopped" | "next" | "resolved";

export const TASK_STATES: { id: TaskState; label: string; hint: string }[] = [
  { id: "ready", label: "Ready for you", hint: "Waiting on you to decide, or finished and not read" },
  { id: "working", label: "Working", hint: "An agent is on it now" },
  { id: "stopped", label: "Stopped", hint: "Ended, cut off, or at a usage limit" },
  { id: "next", label: "Up next", hint: "Your best-scored ideas, ready to start" },
  { id: "resolved", label: "Resolved", hint: "Finished and read, or archived today" },
];

/** Why a task is where it is. `decide`: Decisions lists it (a card that
 *  asks, or a prompt); `prompt`: waiting on a prompt Decisions doesn't list
 *  (put away there, or one the phone can't answer). */
export type Why = "decide" | "prompt" | "unread" | "working" | "starting" | "not started" | "limit" | "ended" | "cut off" | "done" | "archived";

/** A thread as a task. Up next's are ideas (NextIdea). */
export interface Task extends HostThread {
  state: Exclude<TaskState, "next">;
  why: Why;
  /** When it got where it is, ms: its status change, or when it was archived. */
  since: number;
  /** Its place in Decisions' list (to decide), else its machine's in the list of machines. */
  order: number;
}

export interface TaskInput {
  machines: ThreadMachine[];
  /** The threads Decisions shows, by threadKey (decisionsAcross()'s `key`), in its order. */
  decisions: readonly string[];
  /** Threads stopped at a usage limit, by threadKey (S85's auto-continue record). */
  limited?: ReadonlySet<string>;
  /** Threads nebula still has at work whose limit has reset, by threadKey: they wait for your Continue (standing.ts). */
  waits?: ReadonlySet<string>;
  /** Leads' threads, by threadKey: their projects' chats. */
  hide?: ReadonlySet<string>;
  now: number;
}

/** How long an archived thread stays under Resolved. */
export const ARCHIVED_SHOWN_MS = 24 * 3600_000;

/** How long a thread that hasn't taken a prompt counts as starting: its
 *  worktree's setup can take a while. */
export const STARTING_MS = 3600_000;

/** The assistant's thread is the chat, not a task (S97: by its folder,
 *  `~/.local/share/observatory/assistant/`, as assistant.ts knows it). */
export { isAssistant };

/** Where a thread stands; null when it isn't a task (archived over a day ago). */
export function stateOf(a: Agent, key: string, i: Pick<TaskInput, "limited" | "waits" | "now"> & { decisions: ReadonlySet<string> }): { state: Task["state"]; why: Why; since: number } | null {
  if (a.archived) {
    const at = a.archived_at || a.status_changed_at;
    return i.now - at < ARCHIVED_SHOWN_MS ? { state: "resolved", why: "archived", since: at } : null;
  }
  const since = a.status_changed_at;
  // What Decisions lists is Ready for you, whatever else is true of it.
  if (i.decisions.has(key)) return { state: "ready", why: "decide", since };
  if (a.status === "needs_feedback" || i.waits?.has(key)) return { state: "ready", why: "prompt", since };
  // A limit stops it whatever the daemon calls it (Codex at its limit can look busy).
  if (i.limited?.has(key)) return { state: "stopped", why: "limit", since };
  if (a.status === "running") return { state: "working", why: "working", since };
  // Opened and never told anything, it isn't at work, however long it's been.
  if (a.status === "fresh") return i.now - since < STARTING_MS || a.recent_prompts?.length ? { state: "working", why: "starting", since } : { state: "resolved", why: "not started", since };
  if (a.status === "terminated") return { state: "stopped", why: "ended", since };
  if (a.status === "disconnected") return { state: "stopped", why: "cut off", since };
  return a.unseen ? { state: "ready", why: "unread", since } : { state: "resolved", why: "done", since };
}

/** Every thread on every machine as a task, leads and the assistant left out. */
export function tasksAcross(i: TaskInput): Task[] {
  const listed = new Map(i.decisions.map((k, at) => [k, at]));
  const by = { ...i, decisions: new Set(listed.keys()) };
  const out: Task[] = [];
  i.machines.forEach((m, at) => {
    for (const a of Object.values(m.world.agents)) {
      const row = rowOf(m, a);
      if (i.hide?.has(row.key) || isAssistant(row.project)) continue;
      // What went to another agent has nothing left for you: not stopped, over.
      const over = a.status === "terminated" && m.given?.has(a.id);
      const s = over ? { state: "resolved" as const, why: "done" as const, since: a.status_changed_at } : stateOf(a, row.key, by);
      if (s) out.push({ ...row, ...s, order: s.why === "decide" ? (listed.get(row.key) ?? 0) : at });
    }
  });
  return out;
}

/** Ready for you's order: Decisions' list as it orders it, then other
 *  prompts, then what's finished unread. */
const READY_RANK: Partial<Record<Why, number>> = { decide: 0, prompt: 1, unread: 2 };

export type ByState = Record<Exclude<TaskState, "next">, Task[]>;

/** The tasks by state, each newest first (then the machines' order); to
 *  decide in Decisions' own order. */
export function byState(tasks: readonly Task[]): ByState {
  const out: ByState = { working: [], ready: [], stopped: [], resolved: [] };
  for (const t of tasks) out[t.state].push(t);
  const newest = (a: Task, b: Task) => b.since - a.since || a.order - b.order || a.key.localeCompare(b.key);
  for (const k of Object.keys(out) as (keyof ByState)[]) out[k].sort(newest);
  const rank = (t: Task) => READY_RANK[t.why] ?? 3;
  out.ready.sort((a, b) => rank(a) - rank(b) || (a.why === "decide" && b.why === "decide" ? a.order - b.order : newest(a, b)));
  return out;
}

/** Ready for you, split: threads to answer and threads to read. The same
 *  words wherever they're counted, always in threads, however many questions
 *  one asks. */
export function readySplit(ready: readonly Task[]): { answer: number; read: number } {
  const read = ready.filter((t) => t.why === "unread").length;
  return { answer: ready.length - read, read };
}

/** "1 to answer · 2 to read", leaving out what there's none of. */
export function readyWords(ready: readonly Task[]): string {
  const { answer, read } = readySplit(ready);
  return [answer ? `${answer} to answer` : "", read ? `${read} to read` : ""].filter(Boolean).join(" · ");
}

export const threadsToAnswer = (n: number) => `${n} ${n === 1 ? "thread" : "threads"} to answer`;

// ---- Up next ---------------------------------------------------------------

/** A machine's ideas, as its desktop keeps them (read_desktop_prefs). */
export interface IdeaMachine {
  hostId: string;
  name: string;
  world: { projects: Record<string, Project> };
  ideas?: Idea[];
  projectReach?: Record<string, number>;
}

/** An idea to start, on the machine that keeps it. */
export interface NextIdea {
  key: string;
  hostId: string;
  hostName: string;
  idea: Idea;
  score: Score;
  /** Its project on that machine, found by repo path; null for Unsorted or one not there. */
  project: Project | null;
}

export const UP_NEXT = 5;

/** The open scored ideas across machines, best first (rice.ts's order, then
 *  the machines'), at most `max`. */
export function upNext(machines: readonly IdeaMachine[], today: string, max = UP_NEXT): NextIdea[] {
  const all = machines.flatMap((m, at) => {
    const byPath = new Map(Object.values(m.world.projects).map((p) => [p.repo_path, p]));
    return rank(m.ideas ?? [], m.projectReach, today).map((r, i) => ({
      at,
      i,
      next: {
        key: `${m.hostId}/${r.idea.id}`,
        hostId: m.hostId,
        hostName: m.name,
        idea: r.idea,
        score: r.score,
        project: r.idea.project ? (byPath.get(r.idea.project) ?? null) : null,
      },
    }));
  });
  // Each machine's list is in rice.ts's order already; across them, the score.
  all.sort((a, b) => b.next.score.score - a.next.score.score || a.at - b.at || a.i - b.i);
  return all.slice(0, max).map((x) => x.next);
}

// ---- A row's line ----------------------------------------------------------

/** A reply's first line, as a row says it: Markdown's marks and links
 *  dropped, whitespace folded, cut past `max`. */
export function firstLine(text: string, max = 140): string | null {
  for (const raw of text.split("\n")) {
    const line = raw
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*|\d+[.)]\s+)/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|`)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!line || /^[-*_=]{3,}$/.test(line)) continue;
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
  }
  return null;
}
