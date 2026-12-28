// What New task remembers (round 1 of the phone's improvements): the task
// you were typing, kept if you leave the form before Start, and, for each
// project, where you last started one (the machine, a new worktree or the
// main checkout, the agent), so the next opens with those picked. Which
// project it opens on: the one it was opened from, else the newest draft's,
// else whichever came last of the project you last started a task in and
// the thread you last read. Round 3: a draft per project (one per project
// however many machines have it), so typing or starting in one never
// touches another's; a worktree a failed Start made is kept with it. Pure,
// with the phone's storage handed in, so its tests run under Node.
import type { Hand } from "@shared/nebula/startOn";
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
  /** The machine's project it was typed for; its key in `drafts`. */
  at: At;
  /** A worktree a failed Start made, picked again for the retry. */
  worktree?: string;
  picks?: DraftPicks;
  /** When it was last written (ms). */
  t: number;
}

/** What a form keeps: a draft without its place and time. */
export type DraftText = Pick<TaskDraft, "task" | "branch" | "worktree" | "picks">;

/** What was picked by hand for it: the branch it's from, and what it runs on. */
export interface DraftPicks {
  base?: string;
  run?: string;
  hand?: Hand;
}

/** Those of them that were picked. */
export const draftPicks = (p: { base: string | null; run: string | null; hand: Hand }): DraftPicks => ({
  ...(p.base ? { base: p.base } : {}),
  ...(p.run ? { run: p.run } : {}),
  ...(Object.keys(p.hand).length ? { hand: p.hand } : {}),
});

export interface TaskMemory {
  /** Unsent tasks by the machine's project they were typed for (`habitKey`),
   *  at most one per project. */
  drafts: Record<string, TaskDraft>;
  /** Habits by the machine's project they were started in (`habitKey`):
   *  a group's key changes once its origin is known, a machine's project
   *  id doesn't. */
  habits: Record<string, Habit>;
  /** The project a task was last started in, and when (ms). */
  started: (At & { t: number }) | null;
  /** The project of the thread last read, and when (ms). */
  read: (At & { t: number }) | null;
}

export const EMPTY: TaskMemory = { drafts: {}, habits: {}, started: null, read: null };

/** Drafts kept: none older than this, and at most `DRAFTS_MAX`, newest
 *  first, so a removed project's doesn't stay forever. */
export const DRAFT_DAYS = 30;
export const DRAFTS_MAX = 20;

const str = (v: unknown): v is string => typeof v === "string";
const isAt = (v: unknown): v is At => !!v && typeof v === "object" && str((v as At).hostId) && str((v as At).projectId);
const stamped = (v: unknown): (At & { t: number }) | null => {
  const t = (v as { t?: unknown } | null)?.t;
  return isAt(v) && typeof t === "number" ? { hostId: v.hostId, projectId: v.projectId, t } : null;
};
const hasText = (d: DraftText) => !!(d.task.trim() || d.branch.trim() || d.worktree);

function readDraft(v: unknown): TaskDraft | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  if (!isAt(d.at)) return null;
  const draft: TaskDraft = { task: str(d.task) ? d.task : "", branch: str(d.branch) ? d.branch : "", at: { hostId: d.at.hostId, projectId: d.at.projectId }, t: typeof d.t === "number" ? d.t : 0 };
  if (str(d.worktree) && d.worktree) draft.worktree = d.worktree;
  const p = d.picks as Record<string, unknown> | null | undefined;
  if (p && typeof p === "object") draft.picks = { ...(str(p.base) ? { base: p.base } : {}), ...(str(p.run) ? { run: p.run } : {}), ...(p.hand && typeof p.hand === "object" ? { hand: p.hand as Hand } : {}) };
  return hasText(draft) ? draft : null;
}

/** The stored memory, with anything unreadable left out. Round 2's one
 *  `draft` becomes its project's. */
export function readMemory(raw: string | null): TaskMemory {
  let v: Record<string, unknown>;
  try {
    v = raw ? JSON.parse(raw) : {};
  } catch {
    return EMPTY;
  }
  if (!v || typeof v !== "object") return EMPTY;
  const drafts: Record<string, TaskDraft> = {};
  for (const d of [readDraft(v.draft), ...Object.values((v.drafts as Record<string, unknown>) ?? {}).map(readDraft)]) if (d) drafts[habitKey(d.at)] = d;
  const habits: Record<string, Habit> = {};
  for (const [k, h] of Object.entries((v.habits as Record<string, Partial<Habit>>) ?? {})) {
    if (h && str(h.hostId) && (h.where === "new" || h.where === "main") && str(h.run)) habits[k] = { hostId: h.hostId, where: h.where, run: h.run, t: typeof h.t === "number" ? h.t : 0 };
  }
  return { drafts, habits, started: stamped(v.started), read: stamped(v.read) };
}

const groupAt = (groups: ProjectGroup[], at: At | null | undefined) => (at ? groups.find((g) => g.locations.some((l) => l.hostId === at.hostId && l.projectId === at.projectId)) : undefined);

/** Where a habit or a draft is kept: the machine's project. */
export const habitKey = (at: At) => `${at.hostId}/${at.projectId}`;

/** A project's habit: the newest started in any of its places. Round 1
 *  kept them by the group's key; one still there counts too. */
export function habitOf(m: TaskMemory, g: ProjectGroup): Habit | undefined {
  let best: Habit | undefined;
  for (const h of [...g.locations.map((l) => m.habits[habitKey(l)]), m.habits[g.key]]) {
    if (h && (!best || h.t > best.t)) best = h;
  }
  return best;
}

/** A project's unsent task: the newest typed in any of its places. The
 *  form shows only the draft of the project it's on, so another project's
 *  (a removed one's too) never fills it. */
export function draftOf(m: TaskMemory, g: ProjectGroup | null | undefined): TaskDraft | null {
  let best: TaskDraft | null = null;
  for (const l of g?.locations ?? []) {
    const d = m.drafts[habitKey(l)];
    if (d && (!best || d.t > best.t)) best = d;
  }
  return best;
}

/** The project and machine New task opens on: the one it was opened from
 *  (a project's Start a task), else the newest draft's, else the newer of
 *  the last started and the last read, else none (the form takes its
 *  first). The machine is the one named; a project you only chose a group
 *  for gets its habit's machine from `placeFor`. */
export function openOn(groups: ProjectGroup[], from: At | null, memory: TaskMemory): At | null {
  if (groupAt(groups, from)) return from;
  const drafted = Object.values(memory.drafts)
    .filter((d) => groupAt(groups, d.at))
    .sort((a, b) => b.t - a.t)[0];
  if (drafted) return drafted.at;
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

/** Old and surplus drafts dropped (DRAFT_DAYS, DRAFTS_MAX); round 2's,
 *  which has no time, only by the count. */
function pruned(drafts: Record<string, TaskDraft>, now: number): Record<string, TaskDraft> {
  const kept = Object.entries(drafts)
    .filter(([, d]) => !d.t || now - d.t < DRAFT_DAYS * 86_400_000)
    .sort(([, a], [, b]) => b.t - a.t)
    .slice(0, DRAFTS_MAX);
  return Object.fromEntries(kept);
}

/** Memory with what a form typed kept for `to` (none: its draft gone).
 *  `clear`: other places whose draft this replaces (the place it was
 *  typed for before the form moved, its project's other machines). Every
 *  other project's draft stays as it was. */
export function putDraft(m: TaskMemory, to: At, draft: DraftText | null, clear: At[], now: number): TaskMemory {
  const drafts = { ...m.drafts };
  for (const c of clear) delete drafts[habitKey(c)];
  if (draft && hasText(draft)) {
    const d: TaskDraft = { task: draft.task, branch: draft.branch, at: { hostId: to.hostId, projectId: to.projectId }, t: now };
    if (draft.worktree) d.worktree = draft.worktree;
    if (draft.picks && Object.keys(draft.picks).length) d.picks = draft.picks;
    drafts[habitKey(to)] = d;
  } else delete drafts[habitKey(to)];
  return { ...m, drafts: pruned(drafts, now) };
}

/** Memory after a Start: the habit noted, its own draft gone. */
export function afterStart(m: TaskMemory, at: At, habit: Pick<Habit, "where" | "run">, now: number): TaskMemory {
  const drafts = { ...m.drafts };
  delete drafts[habitKey(at)];
  return { ...m, drafts, habits: { ...m.habits, [habitKey(at)]: { hostId: at.hostId, ...habit, t: now } }, started: { ...at, t: now } };
}

/** Keeps the memory in the phone's storage; writes go after the stored copy
 *  is read, so one made before it never writes over what was there. A read
 *  that fails is tried again at the next change, and nothing is written
 *  until one succeeds: what's changed meanwhile lasts this run. A draft
 *  set or cleared before the read stays as it was set, so a Start's
 *  cleared draft doesn't come back from the stored copy. */
export class TaskMemoryStore {
  private m: TaskMemory = EMPTY;
  /** The stored copy has been read, or a read failed: the form goes on. */
  ready = false;
  /** The stored copy has been read, so writing keeps it. */
  private read = false;
  /** Drafts set or cleared before the stored copy was read. */
  private early = new Set<string>();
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
        const drafts = { ...stored.drafts };
        for (const k of this.early) {
          if (this.m.drafts[k]) drafts[k] = this.m.drafts[k];
          else delete drafts[k];
        }
        this.early.clear();
        this.set({
          drafts,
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
    const before = this.m.drafts;
    this.set(f(this.m));
    if (!this.read) for (const k of new Set([...Object.keys(before), ...Object.keys(this.m.drafts)])) if (before[k] !== this.m.drafts[k]) this.early.add(k);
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
