// What New task starts on in a project: the agent and the kind of checkout
// (the main one, or a new worktree) picked for its last task there, so the
// tenth task of the day needs no picking. Settings' defaults still mean
// something: one changed after a pick takes over again. Kept by the repo folder's name, which a
// project's clones on other machines share (remote.ts `repoKey`), next to
// where it ran last (runOn.ts `lastMachine`). A model, an effort or a care
// level picked for one thread is that thread's own and isn't kept.
// Free of the app, so its tests run under plain Node.

const KEY = "observatory.taskDefaults";
/** Projects kept, the most recently used last. */
const MAX_KEPT = 200;

export interface LastUsed {
  /** The agent's kind ("claude", "codex"…) picked for the last task. */
  kind?: string;
  /** Settings' default agent when it was picked. */
  kindOver?: string;
  /** Whether a new worktree was picked rather than a checkout that was there. */
  fresh?: boolean;
  /** Settings' "new tasks get a worktree" when it was picked. */
  freshOver?: boolean;
  at: number;
}

type Kept = Record<string, LastUsed>;
type Reads = Pick<Storage, "getItem">;
type Writes = Pick<Storage, "getItem" | "setItem">;

function read(store: Reads): Kept {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function write(store: Writes, kept: Kept) {
  const newest = Object.entries(kept)
    .filter(([, v]) => v && typeof v === "object")
    .sort((a, b) => (a[1].at ?? 0) - (b[1].at ?? 0))
    .slice(-MAX_KEPT);
  try {
    store.setItem(KEY, JSON.stringify(Object.fromEntries(newest)));
  } catch {
    // Forgetting a default only means picking it again.
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);

/** What the project's last task started on, if one did. */
export function lastUsed(repo: string, store: Reads = localStorage): LastUsed | null {
  const v = repo ? read(store)[repo] : undefined;
  if (!v || typeof v !== "object") return null;
  return { kind: str(v.kind), kindOver: str(v.kindOver), fresh: bool(v.fresh), freshOver: bool(v.freshOver), at: Number(v.at) || 0 };
}

/** What a started task leaves for the next one: only what was picked in the
 *  box. An agent that came with a duplicate or a preset, a checkout the task
 *  was opened from or that a linked issue chose, and a fan-out's several
 *  worktrees say nothing about the next task. */
export function picked(o: { kind: string; kindPicked: boolean; preset: boolean; fresh: boolean; wherePicked: boolean; fanning: boolean }): { kind?: string; fresh?: boolean } {
  return { kind: o.kindPicked && !o.preset ? o.kind : undefined, fresh: o.wherePicked && !o.fanning ? o.fresh : undefined };
}

/** Note what was picked for a task in the project, with what Settings gave
 *  then (`defaults`). A part left out keeps what was there. */
export function rememberUsed(
  repo: string,
  used: { kind?: string; fresh?: boolean },
  defaults: { kind: string; fresh: boolean },
  store: Writes = localStorage,
  now = Date.now(),
) {
  if (!repo || (used.kind === undefined && used.fresh === undefined)) return;
  const kept = read(store);
  const was = kept[repo] && typeof kept[repo] === "object" ? kept[repo] : {};
  kept[repo] = {
    ...was,
    ...(used.kind !== undefined ? { kind: used.kind, kindOver: defaults.kind } : {}),
    ...(used.fresh !== undefined ? { fresh: used.fresh, freshOver: defaults.fresh } : {}),
    at: now,
  };
  write(store, kept);
}

/** The agent New task opens on: the one picked for the project's last task,
 *  while it's still turned on and Settings' default agent is what it was
 *  then. A default changed since (Make default, Settings › Agents) is a
 *  newer wish, and wins. */
export function openingKind<K extends string>(last: LastUsed | null, enabled: readonly K[], fallback: K): K {
  if (last?.kindOver !== fallback) return fallback;
  return enabled.find((k) => k === last.kind) ?? fallback;
}

/** Whether New task opens on a new worktree: as picked for the project's
 *  last task, unless Settings' "new tasks get a worktree" changed since. */
export function opensFresh(last: LastUsed | null, setting: unknown): boolean {
  const on = setting === true;
  return last?.fresh !== undefined && last.freshOver === on ? last.fresh : on;
}
