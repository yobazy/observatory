// What New task starts on in a project: the agent and the kind of checkout
// (the main one, or a new worktree) its last task there used, so the tenth
// task of the day needs no picking. Kept by the repo folder's name, which a
// project's clones on other machines share (remote.ts `repoKey`), next to
// where it ran last (runOn.ts `lastMachine`). A model, an effort or a care
// level picked for one thread is that thread's own and isn't kept.
// Free of the app, so its tests run under plain Node.

const KEY = "observatory.taskDefaults";
/** Projects kept, the most recently used last. */
const MAX_KEPT = 200;

export interface LastUsed {
  /** The agent's kind ("claude", "codex"…). */
  kind?: string;
  /** Whether it started in a new worktree rather than a checkout that was there. */
  fresh?: boolean;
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

/** What the project's last task started on, if one did. */
export function lastUsed(repo: string, store: Reads = localStorage): LastUsed | null {
  const v = repo ? read(store)[repo] : undefined;
  if (!v || typeof v !== "object") return null;
  return { kind: typeof v.kind === "string" ? v.kind : undefined, fresh: typeof v.fresh === "boolean" ? v.fresh : undefined, at: Number(v.at) || 0 };
}

/** Note what a task in the project started on. A part left out (a task
 *  opened from one checkout says nothing about the next one's) keeps what
 *  was there. */
export function rememberUsed(repo: string, used: { kind?: string; fresh?: boolean }, store: Writes = localStorage, now = Date.now()) {
  if (!repo) return;
  const kept = read(store);
  const was = kept[repo] && typeof kept[repo] === "object" ? kept[repo] : undefined;
  kept[repo] = { kind: used.kind ?? was?.kind, fresh: used.fresh ?? was?.fresh, at: now };
  write(store, kept);
}

/** Make default was pressed: every project starts on the new default
 *  agent, not on what each used last. Where they start is kept. */
export function forgetKinds(store: Writes = localStorage) {
  const kept = read(store);
  for (const v of Object.values(kept)) if (v && typeof v === "object") delete v.kind;
  write(store, kept);
}

/** The agent New task opens on: the one the project used last while it's
 *  still turned on, else the default. */
export function openingKind<K extends string>(last: LastUsed | null, enabled: readonly K[], fallback: K): K {
  return enabled.find((k) => k === last?.kind) ?? fallback;
}

/** Whether New task opens on a new worktree: as the project's last task
 *  did, else as Settings' "new tasks get a worktree" says. */
export function opensFresh(last: LastUsed | null, setting: unknown): boolean {
  return last?.fresh ?? setting === true;
}
