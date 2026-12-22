// The desk's log (leadLog.ts) by piece of work. A branch that was started,
// nudged, merged, archived and removed is five rows in the order they
// happened, and a dozen branches a day bury your answers and the one that
// failed under sixty of them. Here each branch is one row saying what became
// of it, with its steps inside, and what belongs to no branch (your answers,
// the lead's notes) stays a row of its own. Also the tally over the fold:
// what happened since you last wrote, in a line. Pure, so its tests run under
// plain Node.
import { LINE_PREFIX } from "./lead.ts";
import type { LogRow } from "./leadLog.ts";
import { splitHeld } from "./leadWake.ts";

export interface LogGroup {
  /** `w<branch>`, or `t<agent id>` for a thread in the main checkout. */
  key: string;
  /** The thread's title, else the branch. */
  title: string;
  /** The latest of its rows (ms). */
  at: number;
  /** What became of it, oldest first: "started, merged #12, archived 2, removed". */
  steps: string;
  /** Something went wrong that nothing since has put right. */
  bad: boolean;
  /** The thread to open: the one its latest row is about. */
  thread?: string;
  /** Its rows, newest first. */
  rows: LogRow[];
}

export type LogItem = ({ group: LogGroup } | { row: LogRow }) & { key: string; at: number };

const ABOUT = / on (\S+) \(agent ([\w-]+)\)/;
const body = (line: string) => (line.startsWith(LINE_PREFIX) ? line.slice(LINE_PREFIX.length) : "");

/** Which branch each thread and PR belongs to, and each thread's title, read
 *  off every line the lead was sent (the routine ones the log leaves out
 *  too). */
export function workIndex(lines: readonly string[]): { branchOf: Map<string, string>; titleOf: Map<string, string> } {
  const branchOf = new Map<string, string>();
  const titleOf = new Map<string, string>();
  for (const line of lines) {
    const b = body(line);
    let m: RegExpMatchArray | null;
    if ((m = b.match(/^started (\S+) \(agent ([\w-]+)\)$/))) branchOf.set(m[2], m[1]);
    else if ((m = b.match(/^(?:finished|failed|stalled|needs you|safe to close|DONE \w+|exited|lost|(?:PR opened|CI failed|CI passed|PR merged) #(\d+)): (.*)$/))) {
      const about = m[2].match(ABOUT);
      if (!about) continue;
      branchOf.set(about[2], about[1]);
      if (m[1]) branchOf.set(`#${m[1]}`, about[1]);
      // A builder names its branch; its reviewer ("Review Cart Badge") doesn't.
      const title = m[2].slice(0, about.index);
      if (!titleOf.has(about[1]) || /^PR |^CI /.test(b)) titleOf.set(about[1], title);
    }
  }
  return { branchOf, titleOf };
}

/** Every line a lead was sent: the app's own record of them, and what its
 *  transcript has under each message. */
export function sentLines(entries: readonly { n: number; kind: string; text: string }[], did: readonly { line: string }[]): string[] {
  return [...did.map((d) => d.line), ...entries.flatMap((e) => (e.kind === "you" && e.n > 0 ? splitHeld(e.text.trim()).lines : []))];
}

/** A row's step in its branch's story, and whether it's trouble or puts
 *  trouble right. Null for a row that isn't about a branch's work. */
function stepOf(b: string): { word: string; target: string; is: "branch" | "thread" | "pr"; tone?: "bad" | "mended" } | null {
  let m: RegExpMatchArray | null;
  if ((m = b.match(/^(started|queued) ([^\s,:]+)/))) return { word: m[1], target: m[2], is: "branch" };
  if ((m = b.match(/^(nudged|archived) ([\w-]+)$/))) return { word: m[1], target: m[2], is: "thread" };
  if ((m = b.match(/^sent your answer to ([\w-]+)$/))) return { word: "answered", target: m[1], is: "thread" };
  if ((m = b.match(/^removed the worktree on (\S+)$/))) return { word: "removed", target: m[1], is: "branch" };
  if ((m = b.match(/^merged (#\d+)/)) || (m = b.match(/^PR merged (#\d+): /)) || (m = b.match(/^the user merged (#\d+) /))) return { word: `merged ${m[1]}`, target: m[1], is: "pr", tone: "mended" };
  if ((m = b.match(/^the user archived ([\w-]+) /))) return { word: "archived", target: m[1], is: "thread" };
  if ((m = b.match(/^CI failed (#\d+): /))) return { word: "checks failed", target: m[1], is: "pr", tone: "bad" };
  if ((m = b.match(/^(failed|stalled|exited|lost): .* \(agent ([\w-]+)\)/))) return { word: m[1] === "exited" || m[1] === "lost" ? "stopped without a report" : m[1], target: m[2], is: "thread", tone: "bad" };
  if ((m = b.match(/^DONE (done|blocked|failed): .* \(agent ([\w-]+)\)/))) return { word: m[1] === "done" ? "reported done" : `reported ${m[1]}`, target: m[2], is: "thread", ...(m[1] === "done" ? {} : { tone: "bad" as const }) };
  if ((m = b.match(/^ASK from .+ \(agent ([\w-]+)\): /))) return { word: "asked the lead", target: m[1], is: "thread" };
  if ((m = b.match(/^refused (START|RELEASE|NUDGE|REPLY|ARCHIVE|REMOVE|MERGE|ASK merge|ASK archive) (\S+?): /))) {
    const verb = { START: "start", RELEASE: "release", NUDGE: "nudge", REPLY: "answer", ARCHIVE: "archive", REMOVE: "remove", MERGE: "merge", "ASK merge": "ask to merge", "ASK archive": "ask to archive" }[m[1]];
    return { word: `didn't ${verb}`, target: m[2], is: m[1] === "START" || m[1] === "RELEASE" || m[1] === "REMOVE" ? "branch" : /merge/i.test(m[1]) ? "pr" : "thread" };
  }
  return null;
}

/** "archived, archived, nudged" as "archived 2, nudged". */
function inWords(words: readonly string[]): string {
  const out: { word: string; n: number }[] = [];
  for (const word of words) {
    const last = out[out.length - 1];
    // A merge is said by the app and again by GitHub: once here.
    if (/^merged #/.test(word) ? out.some((o) => o.word === word) : false) continue;
    if (last?.word === word) last.n++;
    else out.push({ word, n: 1 });
  }
  return out.map((o) => (o.n > 1 ? `${o.word} ${o.n}` : o.word)).join(", ");
}

/** The log with each branch's rows as one, newest first. `lines` is every
 *  line the lead was sent; `main` the name of the project's main checkout,
 *  whose threads are each their own piece of work. */
export function logGroups(rows: readonly LogRow[], lines: readonly string[], o: { main?: string; name?: (agentId: string) => string | undefined } = {}): LogItem[] {
  const { branchOf, titleOf } = workIndex(lines);
  const groups = new Map<string, LogRow[]>();
  const alone: LogRow[] = [];
  for (const row of rows) {
    const step = row.line && row.kind !== "answer" ? stepOf(body(row.line)) : null;
    // A branch by its own name, a thread or a PR by the branch it's on.
    const branch = !step ? undefined : step.is === "branch" ? step.target : branchOf.get(step.target);
    const thread = row.thread ?? (step?.is === "thread" ? step.target : undefined);
    const key = !step ? null : branch !== undefined && branch !== o.main ? `w${branch}` : thread ? `t${thread}` : null;
    if (!key) alone.push(row);
    else groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const items: LogItem[] = alone.map((row) => ({ row, key: row.key, at: row.at }));
  for (const [key, mine] of groups) {
    if (mine.length === 1) {
      items.push({ row: mine[0], key: mine[0].key, at: mine[0].at });
      continue;
    }
    const newest = [...mine].sort((a, b) => b.at - a.at);
    const steps = [...newest].reverse().map((r) => stepOf(body(r.line!))!);
    let bad = false;
    for (const s of steps) bad = s.tone === "bad" ? true : s.tone === "mended" ? false : bad;
    const thread = newest.find((r) => r.thread)?.thread;
    const title = key[0] === "w" ? (titleOf.get(key.slice(1)) ?? key.slice(1)) : ((thread && o.name?.(thread)) ?? key.slice(1));
    items.push({ key: `g${key}`, at: newest[0].at, group: { key, title, at: newest[0].at, steps: inWords(steps.map((s) => s.word)), bad, ...(thread ? { thread } : {}), rows: newest } });
  }
  return items.sort((a, b) => b.at - a.at);
}

const COUNTED: [RegExp, (n: number) => string][] = [
  [/^(?:merged #\d+|the user merged #\d+ )/, (n) => `${n} merged`],
  [/^started /, (n) => `${n} started`],
  [/^(?:archived |the user archived )/, (n) => `${n} archived`],
  [/^removed the worktree /, (n) => `${n} ${n === 1 ? "worktree" : "worktrees"} removed`],
  [/^nudged /, (n) => `${n} nudged`],
  [/^(?:failed|stalled|exited|lost|CI failed #\d+|DONE (?:blocked|failed)): /, (n) => `${n} went wrong`],
  [/^refused /, (n) => `${n} not done`],
];

/** What the log's rows since `since` (ms) come to, in a line: "4 merged, 9
 *  archived, 1 went wrong". "" when nothing counted happened. */
export function tally(rows: readonly LogRow[], since: number): string {
  const counts = COUNTED.map(() => 0);
  for (const r of rows) {
    if (r.at < since || !r.line) continue;
    const at = COUNTED.findIndex(([re]) => re.test(body(r.line!)));
    if (at >= 0) counts[at]++;
  }
  return COUNTED.flatMap(([, say], i) => (counts[i] ? [say(counts[i])] : [])).join(", ");
}
