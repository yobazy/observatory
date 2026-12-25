// Who started each thread, and which thread it belongs under (S33): the
// app's own record until nebula keeps the tree (S37). Every place the app
// starts a thread writes an entry (createAgent()'s `origin`); a thread that
// another thread started with `nebula spawn` is matched against the spawn
// log S32's guard writes; anything else is yours, with no parent. Read it
// through lineageOf(), or allLineage() for every agent at once (the map).
//
// The record lives in localStorage, kept in memory after the first read, so
// lineageOf() costs a lookup. The pure parts (parseSpawnLine(), reconcile(),
// withStart()) take and return a record and are what the tests check.

export type StartedBy = "you" | "lead" | "top" | "thread" | "automation";

export interface Lineage {
  id: string;
  /** The agent it belongs under; null for a top-level thread, or once its
   *  parent is gone from nebula. */
  parent: string | null;
  startedBy: StartedBy;
  /** The agent that started it, or the automation's name. Kept when the
   *  parent goes. */
  by?: string;
  /** When it started, Unix ms. */
  at: number;
  /** Already there when the record began: isLeadThread() may still go by
   *  its name and prompts. */
  before?: true;
  /** You started it, in the app: not only taken for yours because nothing
   *  says otherwise. */
  sure?: true;
}

/** What a start path says about the thread it's starting. */
export type Origin = Pick<Lineage, "parent" | "startedBy" | "by">;

export interface LineageRecord {
  /** When the record began (its first reconcile). */
  since?: number;
  entries: Record<string, Lineage>;
  /** Spawn-log lines already paired with an agent (spawnKey()). */
  used: string[];
}

export const EMPTY_LINEAGE: LineageRecord = { entries: {}, used: [] };

// ---- the start paths ----

export const byYou = (parent: string | null = null): Origin => ({ startedBy: "you", parent });
/** A lead's START or RELEASE: under the lead. */
export const byLead = (leadId: string): Origin => ({ startedBy: "lead", parent: leadId, by: leadId });
/** A task the top lead starts in a project (3B): under the top lead. */
export const byTop = (topId: string): Origin => ({ startedBy: "top", parent: topId, by: topId });
/** An automation's fix: no parent, the job's name in `by`. */
export const byAutomation = (name: string): Origin => ({ startedBy: "automation", parent: null, by: name });
/** A thread's `nebula spawn`: under that thread. */
export const byThread = (agentId: string): Origin => ({ startedBy: "thread", parent: agentId, by: agentId });

/** The record with `id` started now from `origin`. A start the app made
 *  itself wins over what a refresh guessed for it meanwhile. */
export function withStart(rec: LineageRecord, id: string, origin: Origin, now: number): LineageRecord {
  const entry: Lineage = { id, parent: origin.parent, startedBy: origin.startedBy, at: now };
  if (origin.by) entry.by = origin.by;
  return { ...rec, entries: { ...rec.entries, [id]: entry } };
}

// ---- the spawn log ----

/** One line of `~/.config/observatory/spawns.log`, as S32's guard writes
 *  it: `<time> <agent id> <project id> <worktree id> <task text>`, the time
 *  in RFC 3339 UTC, the task the rest of the line. */
export interface SpawnLine {
  at: number;
  agentId: string;
  projectId: string;
  worktreeId: string;
  task: string;
}

export function parseSpawnLine(line: string): SpawnLine | null {
  const m = line.match(/^(\S+) (\S+) (\S+) (\S+)(?: (.*))?$/);
  if (!m) return null;
  const at = Date.parse(m[1]);
  if (!Number.isFinite(at)) return null;
  return { at, agentId: m[2], projectId: m[3], worktreeId: m[4], task: m[5] ?? "" };
}

export const parseSpawnLog = (lines: string[]): SpawnLine[] =>
  lines.map(parseSpawnLine).filter((l): l is SpawnLine => l !== null);

/** A line's identity, to pair it once. */
export const spawnKey = (l: SpawnLine) => `${l.at} ${l.agentId} ${l.worktreeId}`;

/** How long after a spawn-log line a new agent in its worktree counts as
 *  the one it started. */
export const SPAWN_WINDOW_MS = 30_000;
/** Clocks and the log's whole seconds: a line may read a little later than
 *  the agent was seen. */
const SKEW_MS = 2_000;
/** A new agent is left a moment before it's guessed at, so the app's own
 *  start (withStart()) lands first. */
export const SETTLE_MS = 2_000;
/** An entry whose agent the store hasn't shown yet (just created) is kept
 *  this long before it counts as gone. */
export const ARRIVAL_MS = 60_000;
const KEEP_USED = 500;

// ---- keeping it up to date ----

export interface LineageAgent {
  id: string;
  worktreeId: string;
  projectId: string | null;
}

export interface ReconcileOptions {
  now: number;
  /** When an agent was first seen (Unix ms): the time it's paired with a
   *  spawn line by. */
  seenAt: (id: string) => number;
  /** Not every machine's threads are in yet, so one that isn't listed may
   *  only be on its way: nothing is dropped. */
  partial?: boolean;
}

/** Whether the record has unknown agents to place, and so needs the spawn
 *  log read. */
export function needsLog(rec: LineageRecord, agents: LineageAgent[]): boolean {
  return agents.some((a) => !rec.entries[a.id]);
}

/** The record brought up to date with the agents nebula has now (all of
 *  them, archived too): agents gone are dropped and their children lose
 *  their parent (keeping `startedBy`); each new agent gets an entry, the
 *  oldest first, from the oldest unpaired spawn line in its project and
 *  worktree within SPAWN_WINDOW_MS before it, else as yours. `lines` is
 *  null when the log wasn't read. */
export function reconcile(rec: LineageRecord, agents: LineageAgent[], lines: SpawnLine[] | null, o: ReconcileOptions): LineageRecord {
  const present = new Set(agents.map((a) => a.id));
  const first = rec.since === undefined;
  const entries: Record<string, Lineage> = {};
  for (const [id, e] of Object.entries(rec.entries)) if (o.partial || present.has(id) || o.now - e.at < ARRIVAL_MS) entries[id] = e;

  const used = new Set(rec.used);
  const log = [...(lines ?? [])].sort((a, b) => a.at - b.at);
  const fresh = agents
    .filter((a) => !entries[a.id] && o.now - o.seenAt(a.id) >= SETTLE_MS)
    .sort((a, b) => o.seenAt(a.id) - o.seenAt(b.id) || a.id.localeCompare(b.id));
  for (const a of fresh) {
    const t = o.seenAt(a.id);
    const line = log.find(
      (l) =>
        !used.has(spawnKey(l)) &&
        l.agentId !== a.id &&
        l.worktreeId === a.worktreeId &&
        l.projectId === a.projectId &&
        t - l.at >= -SKEW_MS &&
        t - l.at <= SPAWN_WINDOW_MS,
    );
    if (line) used.add(spawnKey(line));
    const entry = withStart({ ...EMPTY_LINEAGE }, a.id, line ? byThread(line.agentId) : byYou(), t).entries[a.id];
    entries[a.id] = first ? { ...entry, before: true } : entry;
  }

  // A parent gone from nebula (and not just started): its children stay,
  // with no parent and who started them kept.
  for (const e of Object.values(entries))
    if (!o.partial && e.parent && !entries[e.parent] && !present.has(e.parent)) entries[e.id] = { ...e, parent: null };

  // Lines that have left the log's tail can't pair again; the rest stay used.
  const inLog = lines ? new Set(log.map(spawnKey)) : null;
  const keptUsed = [...used].filter((k) => !inLog || inLog.has(k)).slice(-KEEP_USED);
  return { since: rec.since ?? o.now, entries, used: keptUsed };
}

/** Whether the record changed, so a refresh that found nothing new doesn't
 *  write. */
export function sameRecord(a: LineageRecord, b: LineageRecord): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether isLeadThread() may go by a thread's name and prompts: only for
 *  one that was there before the record began (a lead from before S33), or
 *  any while the record hasn't begun. */
export function fromBefore(rec: LineageRecord, id: string): boolean {
  if (rec.since === undefined) return true;
  return rec.entries[id]?.before === true;
}

// ---- storage ----

const KEY = "observatory.lineage";

function load(): LineageRecord {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return { ...EMPTY_LINEAGE };
    const entries: Record<string, Lineage> = {};
    if (raw.entries && typeof raw.entries === "object")
      for (const [id, e] of Object.entries(raw.entries as Record<string, Lineage>))
        if (e && e.id === id && typeof e.startedBy === "string" && typeof e.at === "number") entries[id] = { ...e, parent: typeof e.parent === "string" ? e.parent : null };
    return {
      ...(typeof raw.since === "number" ? { since: raw.since } : {}),
      entries,
      used: Array.isArray(raw.used) ? raw.used.filter((k: unknown) => typeof k === "string") : [],
    };
  } catch {
    return { ...EMPTY_LINEAGE };
  }
}

let cache: LineageRecord | null = null;

// Another window writing the record: read it afresh next time.
if (typeof window !== "undefined") window.addEventListener?.("storage", (e) => e.key === KEY && (cache = null));

export function lineageRecord(): LineageRecord {
  return (cache ??= load());
}

export function saveLineage(rec: LineageRecord) {
  cache = rec;
  try {
    localStorage.setItem(KEY, JSON.stringify(rec));
  } catch {
    // Kept in memory for this run.
  }
}

/** Forget the cached copy (tests, and a reload of the record). */
export function reloadLineage() {
  cache = null;
}

/** Who started a thread and what it sits under; null for one the record
 *  doesn't have yet (a refresh places it within a few seconds). S37 points
 *  this at nebula's own fields. */
export function lineageOf(id: string): Lineage | null {
  return lineageRecord().entries[id] ?? null;
}

/** Every agent's entry at once, by id: for views that draw the whole tree. */
export function allLineage(): Readonly<Record<string, Lineage>> {
  return lineageRecord().entries;
}

/** Whether a thread's news is for you by the record: you started it in the
 *  app, or an automation of yours did. */
export const startedForYou = (e: Lineage | undefined): boolean => !!e && (e.startedBy === "automation" || e.sure === true);

/** Record a thread the app just started (createAgent()); no origin is
 *  you. Read afresh from storage first, so another window's writes aren't
 *  lost. */
export function recordStart(id: string, origin: Origin = byYou(), now = Date.now()) {
  reloadLineage();
  const rec = withStart(lineageRecord(), id, origin, now);
  if (origin.startedBy === "you") rec.entries[id] = { ...rec.entries[id], sure: true };
  saveLineage(rec);
}
