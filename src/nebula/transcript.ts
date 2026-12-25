// A thread as a conversation (transcript.rs), for the reader view: the
// entries, kept in step as the thread grows, and a run of tool calls said
// in one line. Kept free of the app so its tests run under plain Node.
import type { TCompaction, TContext, TLimit } from "./contextGauge.ts";
import type { TMcp } from "./inspectorThread.ts";

export interface TStep {
  tool: string;
  target: string;
  ok: boolean | null;
  /** What it changed as diff lines ("- old", "+ new"), or the end of what
   *  it printed when it failed. */
  detail?: string;
  /** When it was called and when its result came back, Unix ms. */
  startMs?: number;
  endMs?: number;
  /** A command's exit code, when the log says it. */
  exit?: number;
  /** What the call was given, for the tools the reader draws from it: a
   *  TodoWrite's list, a TaskCreate's task, a TaskUpdate's change. */
  input?: unknown;
  /** What its result gave back, for the tools the reader draws from it: the
   *  id a TaskCreate's task got, the tasks a TaskList or TaskGet saw. */
  output?: unknown;
  /** Its call's tool-use id: its whole output is read back by it
   *  (`step_output`), and a subagent's own log is found by it. */
  id?: string;
  /** Cut short by Stop, not failed (transcript.rs). */
  interrupted?: boolean;
  /** The pull request a `gh pr create` opened, from the URL it printed. */
  pr?: string;
  /** A subagent's call: what its result and the CLI's notes say of it. */
  agent?: AgentRun;
}

/** What the log says of a subagent sent off by a call (transcript.rs). */
export interface AgentRun {
  /** The CLI's id for it, which names its log. */
  id?: string;
  /** Its kind: "Explore", "general-purpose". */
  kind?: string;
  tokens?: number;
  /** How long it ran, as the CLI counted it. */
  ms?: number;
  /** Sent to the background: its call came back at once. */
  background?: boolean;
  /** How a background one ended: "completed", "failed", "killed". */
  ended?: string;
}

export interface Entry {
  /** Its place in the thread, from 0. */
  n: number;
  /** "summary": the CLI's recap of what came before, written when it
   *  compacted the conversation. Logged as your message, but you didn't type it. */
  kind: "you" | "claude" | "steps" | "stopped" | "summary";
  text: string;
  /** Unix seconds. */
  at: number;
  steps: TStep[];
  /** Tool results displayed immediately after this entry. */
  images?: string[];
  /** What Claude thought before saying this or taking these steps, and for
   *  how long when the log's times say. */
  thought?: { text: string; secs: number | null };
}

/** "Thought for 12s", or "Thought" when how long isn't known.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/shared/native-chat/transcript/row-content/native-chat-reasoning-row.ts */
export function thoughtLine(secs: number | null | undefined): string {
  return secs == null ? "Thought" : `Thought for ${clock(Math.max(1, secs))}`;
}

export interface Transcript {
  entries: Entry[];
  dropped: number;
  /** When the turn ended (ms), if the log says it has: the CLI takes a
   *  message now, even while the daemon says running for subagents out in
   *  the background. */
  turnEndedAt?: number | null;
  /** Subagents still out in the background as its last turn ended. */
  agentsOut?: number;
  /** The `last` asked for, said back by a server that cut the read to the
   *  newest entries (transcript.rs); an older one leaves it out and sends
   *  them all. */
  last?: number;
  /** How full the context was at the newest request, each compaction's
   *  size, and a usage limit it stopped at (transcript_meter.rs). */
  context?: TContext;
  compactions?: TCompaction[];
  limit?: TLimit;
  /** Its MCP servers as the log last said them (transcript_mcp.rs). */
  mcp?: TMcp;
}

/** Its turn is over and only subagents are out: the thread reads what you
 *  send, though the daemon still says running. The ending has to be from
 *  after it went running: a new turn's prompt reaches the log after the
 *  status changes, so until then the log still shows the turn before. It has
 *  to be from after `sent` too, the last prompt this app typed in, which
 *  changes no status. One the CLI swallowed mustn't stop this for good. */
export function heldAtPrompt(
  a: { status: string; status_changed_at: number },
  turnEndedAt: number | null | undefined,
  sent = 0,
  now = Date.now(),
): boolean {
  const ended = turnEndedAt ?? 0;
  return a.status === "running" && ended > a.status_changed_at && (ended > sent || now - sent > 60_000);
}

/** `prev` brought up to date with `next`, which starts at some entry `prev`
 *  may already hold (the last one, whose steps can still gain results). An
 *  entry read again unchanged is kept as the object it was, and when nothing
 *  changed at all `prev` itself comes back: the Read view redraws only the
 *  rows that changed, and nothing when none did. */
export function merge(prev: Entry[], next: Entry[], dropped: number): Entry[] {
  const kept = prev.filter((e) => e.n >= dropped && (!next.length || e.n < next[0].n));
  const had = new Map(prev.map((e) => [e.n, e]));
  const read = next.map((e) => {
    const was = had.get(e.n);
    return was && sameEntry(was, e) ? was : e;
  });
  const out = [...kept, ...read];
  return out.length === prev.length && out.every((e, i) => e === prev[i]) ? prev : out;
}

/** Whether `b` says what `a` does: a cheap look at what can change in an
 *  entry read again (its text, its steps' results, its thinking), in place of
 *  comparing the two in full. */
export function sameEntry(a: Entry, b: Entry): boolean {
  if (a === b) return true;
  if (a.n !== b.n || a.kind !== b.kind || a.at !== b.at || a.text !== b.text || a.steps.length !== b.steps.length) return false;
  if (a.images?.length !== b.images?.length || a.images?.some((path, i) => path !== b.images?.[i])) return false;
  if (a.thought?.text !== b.thought?.text || a.thought?.secs !== b.thought?.secs) return false;
  return a.steps.every((s, i) => {
    const t = b.steps[i];
    return (
      s.tool === t.tool &&
      s.target === t.target &&
      s.ok === t.ok &&
      s.detail === t.detail &&
      s.endMs === t.endMs &&
      s.exit === t.exit &&
      s.id === t.id &&
      s.interrupted === t.interrupted &&
      s.pr === t.pr &&
      sameJson(s.input, t.input) &&
      sameJson(s.output, t.output) &&
      sameJson(s.agent, t.agent)
    );
  });
}

/** The few small objects a step carries (a todo list, a subagent's report),
 *  compared by what they say. */
const sameJson = (a: unknown, b: unknown) => a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));

/** The tools that change a file. transcript.rs keeps its own list. */
export const EDITS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
const LOOKS = new Set(["Read", "Grep", "Glob", "LS"]);
/** The tools that set or read the plan: TodoWrite, and the Task tools newer
 *  Claude Code uses instead. */
export const PLANS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);

const base = (p: string) => p.split("/").pop() || p;

/** An Artifact step's action, which transcript.rs puts first in its target
 *  ("delete https://claude.ai/artifact/…"). */
const artifactAction = (s: TStep) => (s.tool === "Artifact" ? s.target.split(" ")[0] || "publish" : "");
const ARTIFACT_DID: Record<string, string> = { publish: "published", delete: "deleted" };

/** "Read 3 files, edited sync.ts, ran 2 commands, 1 failed". */
export function stepsLine(steps: TStep[]): string {
  return sentence(steps, false, true);
}

/** A step group's header: "Read 3 files, edited sync.ts, ran 2 commands",
 *  or while it's under way "Reading 3 files, running npm test". What failed
 *  is counted beside it (`failedSteps`), not in it.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/runs/native-chat-tool-run-label.ts */
export function stepsSentence(steps: TStep[], live = false): string {
  return sentence(steps, live, false);
}

/** A call that reported failure; one cut short by Stop didn't fail. */
export const failedStep = (s: TStep) => s.ok === false && !s.interrupted;

/** How many of `steps` failed, and how many Stop cut short.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/runs/NativeChatToolRunCallCounts.tsx */
export function stepCounts(steps: TStep[]): { failed: number; interrupted: number } {
  return { failed: steps.filter(failedStep).length, interrupted: steps.filter((s) => s.interrupted).length };
}

/** "2 failed, 1 interrupted", or "" when neither. */
export function countsLine({ failed, interrupted }: { failed: number; interrupted: number }): string {
  return [failed ? `${failed} failed` : "", interrupted ? `${interrupted} interrupted` : ""].filter(Boolean).join(", ");
}

/** A run's ✓: it settled and every call said it worked. */
export const runSucceeded = (steps: TStep[], running: boolean) => !running && steps.length > 0 && steps.every((s) => s.ok === true);

/** The last line a failed call printed, for its run's folded header. */
export function lastLine(text: string | undefined): string | null {
  const lines = (text ?? "").split("\n").map((l) => l.trim());
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i]) return lines[i].length > 160 ? `${lines[i].slice(0, 159)}…` : lines[i];
  return null;
}

/** The reason a folded run failed: the last line its last failed call
 *  printed, or its exit code. */
export function failedReason(steps: TStep[]): string | null {
  const s = [...steps].reverse().find(failedStep);
  return s ? (lastLine(s.detail) ?? stepExit(s)) : null;
}

/** A tool's name for a step row: an MCP tool as "server / tool". */
export function toolName(tool: string): string {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool);
  return m ? `${m[1]} / ${m[2]}` : tool;
}

/** "exit 1" when a command failed with a code. Nothing when it passed, so a
 *  run of good commands shows only how long each took. */
export const stepExit = (s: TStep): string | null => (s.exit ? `exit ${s.exit}` : null);

/** "2s": how long a command took, when known.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/lines/NativeChatToolAnnotations.tsx */
export function stepTook(s: TStep): string | null {
  if (s.startMs === undefined || s.endMs === undefined || s.endMs < s.startMs) return null;
  const ms = s.endMs - s.startMs;
  return ms < 1000 ? `${Math.round(ms)}ms` : clock(ms / 1000);
}

// "Read" when it's done, "Reading" while it's under way.
const TENSE: Record<string, string> = {
  read: "reading",
  edited: "editing",
  ran: "running",
  "searched the web": "searching the web",
  sent: "sending",
  used: "using",
  published: "publishing",
  deleted: "deleting",
  "updated the plan": "updating the plan",
};

/** A command's first line, without its "cd /long/path &&" or the heredoc it
 *  opens ("python3 - <<'E'"): what it runs, not where, even with the command
 *  on the line after the cd. */
const commandLine = (target: string) =>
  target
    .trim()
    .replace(/^cd\s+\S+\s*(?:&&|;)\s*/, "")
    .split("\n")[0]
    .replace(/\s+(?:-\s+)?<<-?\s*(["']?)\w+\1.*$/, "")
    .trim();

function sentence(steps: TStep[], live: boolean, withFailed: boolean): string {
  const say = (done: string) => (live ? (TENSE[done] ?? done) : done);
  const edited = [...new Set(steps.filter((s) => EDITS.has(s.tool)).map((s) => base(s.target)))];
  const looked = steps.filter((s) => LOOKS.has(s.tool)).length;
  const commands = steps.filter((s) => s.tool === "Bash");
  const failed = commands.filter(failedStep).length;
  const web = steps.filter((s) => s.tool === "WebFetch" || s.tool === "WebSearch").length;
  const subagents = steps.filter((s) => s.tool === "Agent" || s.tool === "Task").length;
  const counted = edited.length ? steps.filter((s) => EDITS.has(s.tool)).length : 0;
  // Publishing or deleting a page is said; reading or listing them isn't.
  const artifacts = new Map<string, number>();
  for (const s of steps) {
    const did = s.ok !== false && ARTIFACT_DID[artifactAction(s)];
    if (did) artifacts.set(did, (artifacts.get(did) ?? 0) + 1);
  }
  const said = [...artifacts.values()].reduce((a, b) => a + b, 0);
  const plans = steps.filter((s) => PLANS.has(s.tool)).length;
  const other = steps.length - counted - looked - commands.length - web - subagents - said - plans;
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const parts: string[] = [];
  if (looked) parts.push(`${say("read")} ${n(looked, "file")}`);
  if (edited.length) parts.push(`${say("edited")} ${edited.length <= 2 ? edited.join(" and ") : n(edited.length, "file")}`);
  if (commands.length)
    parts.push(commands.length === 1 ? `${say("ran")} ${commandLine(commands[0].target) || "a command"}` : `${say("ran")} ${n(commands.length, "command")}`);
  if (failed && withFailed) parts.push(`${failed} failed`);
  if (web) parts.push(say("searched the web"));
  if (subagents) parts.push(`${say("sent")} ${n(subagents, "subagent")}`);
  for (const [did, k] of artifacts) parts.push(`${say(did)} ${k === 1 ? "an artifact" : `${k} artifacts`}`);
  if (plans) parts.push(say("updated the plan"));
  if (other) parts.push(`${say("used")} ${n(other, parts.length ? "other tool" : "tool")}`);
  const line = parts.join(", ");
  return line ? line[0].toUpperCase() + line.slice(1) : live ? "Working" : "Worked";
}

/** The step under way at the end of `entries`, if any. While you have a
 *  command running that comes first: one that went to the background stays
 *  unfinished in the log for good, and would stand in front of the next. */
export function liveStep(entries: Entry[] | undefined, commandRunning: boolean): TStep | null {
  const last = entries?.[entries.length - 1];
  const step = last?.kind === "steps" ? last.steps[last.steps.length - 1] : undefined;
  return !commandRunning && step?.ok === null ? step : null;
}

/** Whether the working line says all of the step under way: a command cut
 *  to its first line, taken out of its cd, or too long for the line has
 *  more to read in its row. */
export const saidWhole = (s: TStep) => s.tool !== "Bash" || (s.target.trim().length <= 60 && commandLine(s.target) === s.target.trim());

/** What the step under way is doing, for the reader's working line:
 *  "Editing sync.ts", "Running npm test". */
export function doingLine(s: TStep): string {
  if (EDITS.has(s.tool)) return `Editing ${base(s.target)}`;
  if (s.tool === "Read") return `Reading ${base(s.target)}`;
  if (LOOKS.has(s.tool)) return "Looking through files";
  const command = commandLine(s.target);
  if (s.tool === "Bash") return command ? `Running ${command}` : "Running a command";
  if (s.tool === "WebFetch" || s.tool === "WebSearch") return "Searching the web";
  if (s.tool === "Agent" || s.tool === "Task") return "Waiting on a subagent";
  if (PLANS.has(s.tool)) return "Updating the plan";
  if (artifactAction(s) === "delete") return "Deleting an artifact";
  if (artifactAction(s) === "publish") return "Publishing an artifact";
  return `Using ${s.tool.replace(/^mcp__.+?__/, "").replace(/_/g, " ")}`;
}

/** What kind of thing the step under way is, for the cat on the working
 *  line to act out. */
export type Act = "edit" | "read" | "run" | "web" | "wait" | "other";

export function actOf(s: TStep): Act {
  if (EDITS.has(s.tool)) return "edit";
  if (LOOKS.has(s.tool)) return "read";
  if (s.tool === "Bash") return "run";
  if (s.tool === "WebFetch" || s.tool === "WebSearch") return "web";
  if (s.tool === "Agent" || s.tool === "Task") return "wait";
  return "other";
}

/** Where `query` occurs in `text`, ignoring case: each start offset. */
export function findAll(text: string, query: string): number[] {
  const q = query.toLowerCase();
  if (!q) return [];
  const t = text.toLowerCase();
  const out: number[] = [];
  for (let at = t.indexOf(q); at >= 0; at = t.indexOf(q, at + q.length)) out.push(at);
  return out;
}

/** "45s", "1m 20s", "1h 5m": how long the turn under way has run. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
