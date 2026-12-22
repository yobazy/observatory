// Search conversations (⌘K, then `?` or Tab): what past Claude Code and Codex
// conversations said, as the `search_conversations` command finds it in their
// own logs (convo_search.rs). This module holds what's pure about it: the
// scope sent, which nebula thread and project a hit belongs to, how a hit is
// named and dated, which turn of a thread it lands on, and the jump the Read
// view takes when one is opened. No app imports, so the tests run under Node.
import { useSyncExternalStore } from "react";

export interface ConvoHit {
  source: "claude" | "codex";
  /** Claude Code's session id, or Codex's thread id. */
  session: string;
  cwd: string;
  /** When it was said (Unix seconds), 0 when the log doesn't say. */
  at: number;
  role: "you" | "agent";
  /** The line around the match, on one line. */
  before: string;
  matched: string;
  after: string;
  firstPrompt: string | null;
  /** It has the query's words, but not as typed. */
  loose?: boolean;
  /** The machine it was said on; null or unset is this one. */
  machine?: string | null;
}

export interface ConvoFound {
  hits: ConvoHit[];
  searched: number;
  logs: number;
  more: boolean;
  timedOut: boolean;
  stale: boolean;
  /** From the index (convoIndex.ts), not a scan of the logs. */
  indexed?: boolean;
  ms: number;
}

/** Several machines' answers as one: as typed first, then what has the
 *  words, each newest first, cut at `limit`. */
export function mergeFound(parts: { machine: string | null; found: ConvoFound }[], limit: number): ConvoFound {
  const hits = parts
    .flatMap(({ machine, found }) => found.hits.map((h) => ({ ...h, machine })))
    .sort((a, b) => Number(!!a.loose) - Number(!!b.loose) || b.at - a.at);
  const sum = (of: (f: ConvoFound) => number) => parts.reduce((n, p) => n + of(p.found), 0);
  const any = (of: (f: ConvoFound) => boolean | undefined) => parts.some((p) => !!of(p.found));
  return {
    hits: hits.slice(0, limit),
    searched: sum((f) => f.searched),
    logs: sum((f) => f.logs),
    more: hits.length > limit || any((f) => f.more),
    timedOut: any((f) => f.timedOut),
    stale: any((f) => f.stale),
    indexed: parts.length > 0 && parts.every((p) => !!p.found.indexed),
    ms: Math.max(0, ...parts.map((p) => p.found.ms)),
  };
}

/** A machine's index, as its `conversation_index_status` says. */
export interface IndexStatus {
  on: boolean;
  /** The first pass is still to finish: searches scan the logs until then. */
  building: boolean;
  done: number;
  total: number;
  conversations: number;
  messages: number;
  bytes: number;
  error: string | null;
}

const size = (bytes: number) => (bytes < 1e9 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${(bytes / 1e9).toFixed(1)} GB`);
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

/** A machine's index in a line, for Settings; null: it couldn't say. */
export function indexLine(s: IndexStatus | null): string {
  if (!s) return "Can't be reached, or its Observatory needs an update.";
  if (!s.on) return "Off. Nothing is kept.";
  if (s.error) return `Stopped: ${s.error}`;
  if (s.building) return s.total ? `Indexing ${s.done.toLocaleString("en-US")} of ${many(s.total, "conversation")}…` : "Finding your conversations…";
  return `${many(s.conversations, "conversation")}, ${many(s.messages, "message")}, ${size(s.bytes)}`;
}

export type ConvoScope = "thread" | "project" | "everything";
export const SCOPES: { id: ConvoScope; label: string }[] = [
  { id: "thread", label: "This thread" },
  { id: "project", label: "This project" },
  { id: "everything", label: "Everything" },
];

/** What the palette's query asks for in conversations: what's after a
 *  leading `?`, else null (the palette's usual list). */
export function convoQuery(q: string): string | null {
  return q.startsWith("?") ? q.slice(1) : null;
}

/** The next scope along (Tab), skipping one that can't apply. */
export function nextScope(now: ConvoScope, can: (s: ConvoScope) => boolean): ConvoScope {
  const order = SCOPES.map((s) => s.id);
  for (let i = 1; i <= order.length; i++) {
    const s = order[(order.indexOf(now) + i) % order.length];
    if (can(s)) return s;
  }
  return now;
}

/** The thread and project the palette opened on, as much as nebula knows. */
export interface ScopeSource {
  agents: { id: string; session_id: string | null; worktree_id: string }[];
  worktrees: Record<string, { project_id: string; path: string }>;
  projects: Record<string, { id: string; repo_path: string }>;
  /** The open thread, and the selected project. */
  agentId: string | null;
  projectId: string | null;
}

export interface ScopeArgs {
  sessions?: string[];
  cwds?: string[];
}

/** What `search_conversations` is told to look in, or null when the scope
 *  has nothing to point at (no thread open, a thread with no log yet).
 *  A project is its folder, its checkouts, and every thread nebula has in
 *  it: a finished thread's worktree may be gone, its log isn't. */
export function scopeArgs(scope: ConvoScope, src: ScopeSource): ScopeArgs | null {
  if (scope === "everything") return {};
  if (scope === "thread") {
    const session = src.agents.find((a) => a.id === src.agentId)?.session_id;
    return session ? { sessions: [session] } : null;
  }
  const project = src.projectId ? src.projects[src.projectId] : undefined;
  if (!project) return null;
  const cwds = [project.repo_path, ...Object.values(src.worktrees).filter((w) => w.project_id === project.id).map((w) => w.path)];
  const sessions = src.agents
    .filter((a) => a.session_id && src.worktrees[a.worktree_id]?.project_id === project.id)
    .map((a) => a.session_id as string);
  return { cwds: [...new Set(cwds.filter(Boolean))], sessions: [...new Set(sessions)] };
}

/** The nebula thread a hit is from, by its session id. */
export function hitThread<A extends { session_id: string | null }>(agents: A[], hit: Pick<ConvoHit, "session">): A | null {
  return agents.find((a) => a.session_id === hit.session) ?? null;
}

/** What was said, for a list under the projects and the threads found by
 *  name: not the threads already in `named`, and last, marked `shown`, the
 *  ones a project above has a row for. */
export function saidApart<R extends { agent: { id: string } }>(said: R[], named: ReadonlySet<string>, above: ReadonlySet<string>): (R & { shown: boolean })[] {
  const rest = said.filter((r) => !named.has(r.agent.id)).map((r) => ({ ...r, shown: above.has(r.agent.id) }));
  return [...rest.filter((r) => !r.shown), ...rest.filter((r) => r.shown)];
}

const under = (cwd: string, dir: string) => {
  const d = dir.replace(/\/+$/, "");
  return !!d && (cwd === d || cwd.startsWith(`${d}/`));
};

/** The project a folder is in: the one whose folder or checkout holds it
 *  most closely. */
export function projectOfCwd<P extends { id: string; repo_path: string }>(
  cwd: string,
  projects: Record<string, P>,
  worktrees: Record<string, { project_id: string; path: string }>,
): P | null {
  let best: { p: P; len: number } | null = null;
  const consider = (id: string, dir: string) => {
    const p = projects[id];
    if (p && under(cwd, dir) && (!best || dir.length > best.len)) best = { p, len: dir.length };
  };
  for (const p of Object.values(projects)) consider(p.id, p.repo_path);
  for (const w of Object.values(worktrees)) consider(w.project_id, w.path);
  return (best as { p: P } | null)?.p ?? null;
}

/** A folder said short: its last part. */
export const folderName = (cwd: string) => cwd.replace(/\/+$/, "").split("/").pop() || cwd;

/** What a conversation nebula doesn't know is called: its first prompt's
 *  first line, else its id's start. */
export function sessionTitle(hit: Pick<ConvoHit, "firstPrompt" | "session">, max = 70): string {
  const line = (hit.firstPrompt ?? "").split("\n").find((l) => l.trim())?.trim() ?? "";
  if (!line) return `Session ${hit.session.slice(0, 8)}`;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When it was said, in local time: "today", "yesterday", "3 Nov", or
 *  "3 Nov 2025" in another year. */
export function hitDate(atSecs: number, now = Date.now()): string {
  if (!atSecs) return "";
  const d = new Date(atSecs * 1000);
  const today = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(today) - day(d)) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  const short = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === today.getFullYear() ? short : `${short} ${d.getFullYear()}`;
}

/** The turn of a thread a hit lands on: the prompt or reply that has the
 *  match and was said closest to its time, else the one said closest to it.
 *  Null for a thread with nothing read yet. */
export function landingEntry(entries: { n: number; kind: string; text: string; at: number }[], query: string, at: number): number | null {
  const q = query.trim().toLowerCase();
  const said = entries.filter((e) => e.kind === "you" || e.kind === "claude");
  const closest = (list: typeof said) =>
    list.reduce<(typeof said)[number] | null>((best, e) => (!best || Math.abs(e.at - at) < Math.abs(best.at - at) ? e : best), null);
  const hit = q ? closest(said.filter((e) => e.text.toLowerCase().includes(q))) : null;
  return (hit ?? closest(said))?.n ?? null;
}

// ---- the jump the Read view takes ----

/** Open a thread's Read view at a match: find `query` there, starting at
 *  the turn said nearest `at`. */
export interface Jump {
  agentId: string;
  query: string;
  at: number;
  /** Tells one jump from the next to the same place. */
  key: number;
}

let pending: Jump | null = null;
let keys = 0;
const listeners = new Set<() => void>();

export function jumpTo(j: Omit<Jump, "key">) {
  pending = { ...j, key: ++keys };
  listeners.forEach((l) => l());
}

/** The jump waiting for thread `agentId`, until it's taken. */
export function pendingJump(agentId: string): Jump | null {
  return pending?.agentId === agentId ? pending : null;
}

export function takeJump(key: number) {
  if (pending?.key === key) pending = null;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useJump(agentId: string): Jump | null {
  return useSyncExternalStore(subscribe, () => pendingJump(agentId));
}
