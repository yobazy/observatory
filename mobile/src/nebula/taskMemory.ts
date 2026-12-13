// What New task remembers (round 1 of the phone's improvements): the task
// you were typing, kept if you leave the form before Start, and, for each
// project, where you last started one (the machine, a new worktree or the
// main checkout, the agent), so the next opens with those picked. Which
// project it opens on: the one it was opened from, else a draft's, else
// whichever came last of the project you last started a task in and the
// thread you last read. Pure, with the phone's storage handed in, so its
// tests run under Node.
import type { ProjectGroup } from "./projectGroups";
import type { KeyValue } from "./putAway";

export const TASK_MEMORY_KEY = "observatory.newTask";

/** A machine's project: the pair New task's form selects. */
export interface At {
  hostId: string;
  projectId: string;
}

/** What you last started in a project. `where` is the kind of place, not
 *  the checkout: "main" picks the main checkout again, "new" a new worktree.
 *  `t`: when (ms), so the newest of a project's machines wins. */
export interface Habit {
  hostId: string;
  where: "new" | "main";
  run: string;
  t: number;
}

export interface TaskDraft {
  task: string;
  /** A branch name typed for the new worktree. */
  branch: string;
  at: At | null;
}

export interface TaskMemory {
  draft: TaskDraft | null;
  /** Habits by the machine's project they were started in (`habitKey`):
   *  a group's key changes once its origin is known, a machine's project
   *  id doesn't. */
  habits: Record<string, Habit>;
  /** The project a task was last started in, and when (ms). */
  started: (At & { t: number }) | null;
  /** The project of the thread last read, and when (ms). */
  read: (At & { t: number }) | null;
}

export const EMPTY: TaskMemory = { draft: null, habits: {}, started: null, read: null };

const str = (v: unknown): v is string => typeof v === "string";
const isAt = (v: unknown): v is At => !!v && typeof v === "object" && str((v as At).hostId) && str((v as At).projectId);
const stamped = (v: unknown): (At & { t: number }) | null => {
  const t = (v as { t?: unknown } | null)?.t;
  return isAt(v) && typeof t === "number" ? { hostId: v.hostId, projectId: v.projectId, t } : null;
};

/** The stored memory, with anything unreadable left out. */
export function readMemory(raw: string | null): TaskMemory {
  let v: Record<string, unknown>;
  try {
    v = raw ? JSON.parse(raw) : {};
  } catch {
    return EMPTY;
  }
  if (!v || typeof v !== "object") return EMPTY;
  const d = v.draft as Record<string, unknown> | undefined;
  const task = d && str(d.task) ? d.task : "";
  const branch = d && str(d.branch) ? d.branch : "";
  const draft = task.trim() || branch.trim() ? { task, branch, at: isAt(d?.at) ? { hostId: d.at.hostId, projectId: d.at.projectId } : null } : null;
  const habits: Record<string, Habit> = {};
  for (const [k, h] of Object.entries((v.habits as Record<string, Partial<Habit>>) ?? {})) {
    if (h && str(h.hostId) && (h.where === "new" || h.where === "main") && str(h.run)) habits[k] = { hostId: h.hostId, where: h.where, run: h.run, t: typeof h.t === "number" ? h.t : 0 };
  }
  return { draft, habits, started: stamped(v.started), read: stamped(v.read) };
}

const groupAt = (groups: ProjectGroup[], at: At | null | undefined) => (at ? groups.find((g) => g.locations.some((l) => l.hostId === at.hostId && l.projectId === at.projectId)) : undefined);

/** Where a habit is kept: the machine's project it was started in. */
export const habitKey = (at: At) => `${at.hostId}/${at.projectId}`;

/** A project's habit: the newest started in any of its places. */
export function habitOf(m: TaskMemory, g: ProjectGroup): Habit | undefined {
  let best: Habit | undefined;
  for (const l of g.locations) {
    const h = m.habits[habitKey(l)];
    if (h && (!best || h.t > best.t)) best = h;
  }
  return best;
}

/** The draft to fill the form with: the one kept, unless the form was
 *  opened from another project (its Start a task), which starts empty and
 *  leaves that draft where it is. */
export function draftFor(groups: ProjectGroup[], from: At | null, m: TaskMemory): TaskDraft | null {
  if (!m.draft || !from) return m.draft;
  const mine = groupAt(groups, m.draft.at);
  return mine && mine === groupAt(groups, from) ? m.draft : null;
}

/** The project and machine New task opens on: the one it was opened from
 *  (a project's Start a task), else the draft's, else the newer of the last
 *  started and the last read, else none (the form takes its first). The
 *  machine is the one named; a project you only chose a group for gets its
 *  habit's machine from `placeFor`. */
export function openOn(groups: ProjectGroup[], from: At | null, memory: TaskMemory): At | null {
  for (const at of [from, memory.draft?.at]) if (groupAt(groups, at)) return at!;
  const recent = [memory.started, memory.read].filter((a): a is At & { t: number } => !!a && !!groupAt(groups, a)).sort((a, b) => b.t - a.t)[0];
  return recent ? { hostId: recent.hostId, projectId: recent.projectId } : null;
}

/** Where a project runs when you haven't picked: its habit's machine when
 *  that's reached, else the preferred machine reached, else the first
 *  reached, else its first. */
export function placeFor(g: ProjectGroup, habit: Habit | undefined, prefer: string | null) {
  const reached = g.locations.filter((l) => l.online);
  return reached.find((l) => l.hostId === habit?.hostId) ?? reached.find((l) => l.hostId === prefer) ?? reached[0] ?? g.locations[0];
}

/** The agent to pick: the habit's when it's still offered, else the first offered. */
export function runFor<T extends string>(habit: Habit | undefined, offered: readonly T[]): T | "terminal" {
  if (habit?.run === "terminal") return "terminal";
  return offered.find((k) => k === habit?.run) ?? offered[0];
}

/** Memory after a Start: the habit noted, the draft gone. */
export function afterStart(m: TaskMemory, at: At, habit: Pick<Habit, "where" | "run">, now: number): TaskMemory {
  return { ...m, draft: null, habits: { ...m.habits, [habitKey(at)]: { hostId: at.hostId, ...habit, t: now } }, started: { ...at, t: now } };
}

/** Keeps the memory in the phone's storage; writes go after the stored copy
 *  is read, so one made before it never writes over what was there. A read
 *  that fails is tried again at the next change, and nothing is written
 *  until one succeeds: what's changed meanwhile lasts this run. */
export class TaskMemoryStore {
  private m: TaskMemory = EMPTY;
  /** The stored copy has been read, or a read failed: the form goes on. */
  ready = false;
  /** The stored copy has been read, so writing keeps it. */
  private read = false;
  private loading: Promise<void> | null = null;
  private readonly subs = new Set<() => void>();
  private readonly store: KeyValue;

  constructor(store: KeyValue) {
    this.store = store;
  }

  get current(): TaskMemory {
    return this.m;
  }

  load(): Promise<void> {
    this.loading ??= this.store.getItem(TASK_MEMORY_KEY).then(
      (raw) => {
        const stored = readMemory(raw);
        this.read = true;
        this.ready = true;
        // What changed before it was read wins over what was stored.
        this.set({
          draft: this.m.draft ?? stored.draft,
          habits: { ...stored.habits, ...this.m.habits },
          started: newer(this.m.started, stored.started),
          read: newer(this.m.read, stored.read),
        });
      },
      () => {
        this.ready = true;
        this.loading = null;
        this.set({ ...this.m });
      },
    );
    return this.loading;
  }

  async update(f: (m: TaskMemory) => TaskMemory): Promise<void> {
    this.set(f(this.m));
    await this.load();
    if (!this.read) return;
    await this.store.setItem(TASK_MEMORY_KEY, JSON.stringify(this.m)).catch(() => {
      // Storage full or gone: kept for this run only.
    });
  }

  subscribe(f: () => void): () => void {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }

  private set(m: TaskMemory) {
    this.m = m;
    this.subs.forEach((f) => f());
  }
}

const newer = <T extends { t: number }>(a: T | null, b: T | null) => (!a ? b : !b ? a : a.t >= b.t ? a : b);
