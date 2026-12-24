// What a lead's limits are counted from, and what it did, kept per project on
// the lead's own machine beside its record (leadRecord.ts), so that whoever
// acts for it next (this app, another copy of it, or that machine's serve)
// counts the same tasks and nudges. It's a file of its own: an older app
// writes the record back without what it doesn't know. Every copy adds what
// it has, and adding the same again changes nothing. Kept free of the app so
// its tests run under plain Node.
import type { LeadAction, LeadTask, Nudge, Outcome } from "./leadActions.ts";
import type { LeadLevel } from "./leadLevel.ts";

/** A line for later: an ARCHIVE waiting out its rest, or one only the Mac
 *  carries out (a RELEASE), left for an app there. */
export type Later = {
  /** The lead, its reply and the line: the same one is only ever noted once. */
  id: string;
  leadId: string;
  projectId: string;
  /** The reply it was in. */
  n: number;
  at: number;
  /** When it was noted (ms). */
  noted: number;
  /** Who has it, since when, and whether it's done with. */
  by?: { copy: string; at: number; done?: true };
} & ({ kind: "archive"; agentId: string; restedSince: number; due: number } | { kind: "mac"; action: LeadAction });

export interface Did {
  at: number;
  line: string;
  /** The machine that did it. */
  by?: string;
}

export interface Shared {
  tasks: LeadTask[];
  nudges: Nudge[];
  did: Did[];
  history: (Outcome & { leadId: string })[];
  later: Later[];
  /** Leads told the desk's rules. */
  rules: string[];
  /** Which telling of them it has had (leadDeskRules.ts RULES_VERSION): one
   *  without it had the first, so what changed since is still owed. */
  rulesAt?: number;
  /** The lead's level as last picked: an app's own card may be behind. */
  level?: { level: LeadLevel; at: number };
}

export const EMPTY_SHARED: Shared = { tasks: [], nudges: [], did: [], history: [], later: [], rules: [] };

const DAY_MS = 24 * 60 * 60_000;
export const KEEP = { tasks: 100, did: 80, history: 40, later: 60, rules: 20 };
/** A task queued in a copy that hasn't started it by now isn't counted: that
 *  copy may never be opened again. */
export const QUEUED_MS = DAY_MS;
/** A copy that has had a line for later this long, and hasn't said how it went, is gone. */
const LEFT_MS = 5 * 60_000;

const list = <T>(x: unknown, ok: (o: Record<string, unknown>) => boolean): T[] =>
  Array.isArray(x) ? (x.filter((o) => o && typeof o === "object" && ok(o)) as T[]) : [];
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** As read from disk; what can't be made out is left out. */
export function parseShared(raw: unknown): Shared {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const l = r.level as Shared["level"] | null;
  return {
    tasks: list(r.tasks, (t) => typeof t.taskId === "string" && typeof t.leadId === "string" && typeof t.projectId === "string"),
    nudges: list(r.nudges, (n) => typeof n.agentId === "string" && typeof n.at === "number"),
    did: list(r.did, (d) => typeof d.line === "string" && typeof d.at === "number"),
    history: list(r.history, (o) => typeof o.leadId === "string" && typeof o.n === "number" && Array.isArray(o.lines) && Array.isArray(o.asks)),
    later: list(r.later, (l) => typeof l.id === "string" && typeof l.leadId === "string" && typeof l.noted === "number" && (l.kind === "mac" || l.kind === "archive")),
    rules: strings(r.rules),
    ...(typeof r.rulesAt === "number" ? { rulesAt: r.rulesAt } : {}),
    ...(l && typeof l === "object" && [1, 2, 3, 4].includes(l.level) && typeof l.at === "number" ? { level: l } : {}),
  };
}

/** The same in any order the keys came in. */
const text = (x: unknown): string =>
  JSON.stringify(x, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const later = <T>(a: T, b: T, at: (x: T) => number): [T, T] => {
  const d = at(a) - at(b) || (text(a) > text(b) ? 1 : -1);
  return d > 0 ? [a, b] : [b, a];
};

/** One task as two copies have it: the later change, with what can't un-happen from either. */
function sameTask(a: LeadTask, b: LeadTask): LeadTask {
  const [new_, old] = later(a, b, (t) => t.mod ?? 0);
  const out = { ...new_ };
  // Whose it is goes by how often it changed hands, never by a clock: a copy
  // that hasn't heard it was taken over mustn't take it back.
  if ((old.moves ?? 0) > (new_.moves ?? 0)) Object.assign(out, { host: old.host, moves: old.moves });
  if (old.launching) out.launching = true;
  if (out.told || old.told) {
    out.told = true;
    delete out.brief;
  }
  if (old.closed) out.closed = true;
  out.agentId ??= old.agentId;
  out.failed ??= old.failed;
  out.escalated ??= old.escalated;
  out.report ??= old.report;
  if (old.readAt !== undefined) out.readAt = Math.max(out.readAt ?? 0, old.readAt);
  for (const k of Object.keys(out) as (keyof LeadTask)[]) if (out[k] === undefined) delete out[k];
  return out;
}

function sameLater(a: Later, b: Later): Later {
  if (!a.by || !b.by) return a.by ? a : b;
  if (a.by.done || b.by.done) return a.by.done ? a : b;
  return later(a, b, (x) => -x.by!.at)[0];
}

function union<T>(a: readonly T[], b: readonly T[], key: (x: T) => string, both: (x: T, y: T) => T = (x, y) => later(x, y, () => 0)[0]): T[] {
  const out = new Map<string, T>();
  for (const x of [...a, ...b]) {
    const had = out.get(key(x));
    out.set(key(x), had === undefined ? x : both(had, x));
  }
  return [...out.values()];
}
const by = <T>(all: T[], at: (x: T) => number, keep = all.length): T[] => all.sort((x, y) => at(x) - at(y) || (text(x) > text(y) ? 1 : -1)).slice(-keep);

/** The level picked last; of two at once, the lower. */
export const laterLevel = (a: Shared["level"], b: Shared["level"]): Shared["level"] => (!a || !b ? (a ?? b) : a.at !== b.at ? (a.at > b.at ? a : b) : a.level < b.level ? a : b);

/** When to note a nudge as sent: no two to a thread are at once, or they'd count as one. */
export function nudgeAt(nudges: readonly Nudge[], agentId: string, now: number): number {
  const taken = new Set(nudges.flatMap((n) => (n.agentId === agentId ? [n.at] : [])));
  while (taken.has(now)) now++;
  return now;
}

/** What two copies have, as one. */
export function merge(a: Shared, b: Shared, now: number): Shared {
  const level = laterLevel(a.level, b.level);
  return {
    tasks: by(union(a.tasks, b.tasks, (t) => t.taskId, sameTask), (t) => t.at, KEEP.tasks),
    nudges: by(
      union(a.nudges, b.nudges, (n) => `${n.agentId}|${n.at}|${n.leadId}`).filter((n) => now - n.at < DAY_MS),
      (n) => n.at,
    ),
    did: by(union(a.did, b.did, (d) => `${d.at}|${d.line}`), (d) => d.at, KEEP.did),
    history: by(union(a.history, b.history, (o) => `${o.leadId}|${o.n}@${o.at}`), (o) => o.at ?? 0, KEEP.history),
    later: by(union(a.later, b.later, (l) => l.id, sameLater), (l) => l.noted, KEEP.later),
    rules: [...new Set([...a.rules, ...b.rules])].sort().slice(-KEEP.rules),
    ...(a.rulesAt !== undefined || b.rulesAt !== undefined ? { rulesAt: Math.max(a.rulesAt ?? 0, b.rulesAt ?? 0) } : {}),
    ...(level ? { level } : {}),
  };
}

export const sameShared = (a: Shared, b: Shared) => text(a) === text(b);

export const CANCELLED_START = "cancelled on the Dispatch board before launch";

/** Where a task in another copy's line is, by what that copy has said of it:
 *  the Dispatch board that has it isn't here. */
export function taskAt(t: LeadTask, now: number): { state: "pending" | "cancelled" | "launched" | "failed"; agentId?: string; launchedAt?: number } {
  if (t.agentId) return { state: "launched", agentId: t.agentId, launchedAt: t.mod ?? t.at };
  if (t.failed === CANCELLED_START) return { state: "cancelled" };
  return { state: t.told || t.failed !== undefined || now - t.at > QUEUED_MS ? "failed" : "pending" };
}

// ---- lines for later ----

/** What's to be done of what was left for later: not begun by anyone, and
 *  begun by a copy that's gone, which nobody can say went through. */
export function laterDue(r: Pick<Shared, "later">, now: number): { fresh: Later[]; cut: Later[] } {
  const open = r.later.filter((l) => !l.by?.done);
  return { fresh: open.filter((l) => !l.by && (l.kind !== "archive" || l.due <= now)), cut: open.filter((l) => l.by && Math.abs(now - l.by.at) > LEFT_MS) };
}

const change = (r: Shared, id: string, f: (l: Later) => Later): Shared => ({ ...r, later: r.later.map((l) => (l.id === id ? f(l) : l)) });

/** The record with `host`'s Dispatch about to start a task: nobody else may
 *  from then on. Null when it isn't that copy's to start. */
export function claimLaunch(r: Shared, taskId: string, host: string): Shared | null {
  const t = r.tasks.find((x) => x.taskId === taskId);
  if (!t || t.told || t.failed !== undefined || t.host !== host) return null;
  return { ...r, tasks: r.tasks.map((x) => (x === t ? { ...t, launching: true } : x)) };
}

/** The tasks a copy that holds the lead takes into its own Dispatch: those
 *  another copy has waiting and hasn't begun. A RELEASE stays with an app. */
export const canTakeOver = (t: LeadTask, host: string): boolean => !t.told && !t.agentId && t.failed === undefined && !t.launching && !t.mac && !!t.brief && !!t.host && t.host !== host;
export function takeOver(r: Shared, taskId: string, host: string): Shared | null {
  const t = r.tasks.find((x) => x.taskId === taskId);
  if (!t || !canTakeOver(t, host)) return null;
  return { ...r, tasks: r.tasks.map((x) => (x === t ? { ...t, host, moves: (t.moves ?? 0) + 1 } : x)) };
}
/** How long a copy that began starting a task has to say how it went. */
export const STARTING_MS = 20 * 60_000;

/** With `copy` having begun it; null when another has, or it's gone. */
export function claimLater(r: Shared, id: string, copy: string, at: number): Shared | null {
  const l = r.later.find((x) => x.id === id);
  return l && !l.by ? change(r, id, (x) => ({ ...x, by: { copy, at } })) : null;
}
export const laterDone = (r: Shared, id: string, at: number): Shared => change(r, id, (l) => ({ ...l, by: { copy: l.by?.copy ?? "", at, done: true } }));
