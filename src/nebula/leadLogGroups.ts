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
  /** `w<branch>` (`w<branch> #2` for the next work on a branch name used
   *  again), or `t<agent id>` for a thread in the main checkout. */
  key: string;
  /** The thread's title, else the branch. */
  title: string;
  /** The latest of its rows (ms). */
  at: number;
  /** What became of it, oldest first: "started, merged #12, 2 archived, removed". */
  steps: string;
  /** Something went wrong that nothing since has put right. */
  bad: boolean;
  /** Its rows, newest first. */
  rows: LogRow[];
}

export type LogItem = ({ group: LogGroup } | { row: LogRow }) & { key: string; at: number };

const ABOUT = / on (\S+) \(agent ([\w-]+)\)/;
const body = (line: string) => (line.startsWith(LINE_PREFIX) ? line.slice(LINE_PREFIX.length) : "");

/** Which branch each thread and PR belongs to, each branch's title, and the
 *  PRs whose checks passed (or that merged) since they last failed, read off
 *  every line the lead was sent, the routine ones the log leaves out too. */
export function workIndex(lines: readonly string[]): { branchOf: Map<string, string>; titleOf: Map<string, string>; mended: Set<string> } {
  const branchOf = new Map<string, string>();
  const titles = new Map<string, { title: string; by: string }[]>();
  const builder = new Map<string, string>();
  const mended = new Set<string>();
  for (const line of lines) {
    const b = body(line);
    let m: RegExpMatchArray | null;
    if ((m = b.match(/^started (\S+) \(agent ([\w-]+)\)$/))) {
      branchOf.set(m[2], m[1]);
      builder.set(m[1], m[2]);
    } else if ((m = b.match(/^(?:finished|failed|stalled|needs you|safe to close|DONE \w+|exited|lost|(PR opened|CI failed|CI passed|PR merged) (#\d+)): (.*)$/))) {
      const about = m[3].match(ABOUT);
      if (!about) continue;
      branchOf.set(about[2], about[1]);
      if (m[2]) branchOf.set(m[2], about[1]);
      if (m[1] === "CI failed") mended.delete(m[2]);
      else if (m[1] === "CI passed" || m[1] === "PR merged") mended.add(m[2]);
      titles.set(about[1], [...(titles.get(about[1]) ?? []), { title: m[3].slice(0, about.index), by: about[2] }]);
    }
  }
  // The thread that was started on the branch names it, else one that
  // isn't its reviewer ("Review Cart Badge"), else whoever spoke first.
  const titleOf = new Map<string, string>();
  for (const [branch, all] of titles) titleOf.set(branch, (all.find((t) => t.by === builder.get(branch)) ?? all.find((t) => !/^review\b/i.test(t.title)) ?? all[0]).title);
  return { branchOf, titleOf, mended };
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
  if ((m = b.match(/^held your (nudge|answer) to ([\w-]+), /))) return { word: /, not sent: the thread is asleep/.test(b) ? `${m[1]} waiting for it to start` : /, not sent: the thread stopped with an error/.test(b) ? `${m[1]} waits, it stopped with an error` : `${m[1]} held at a usage limit`, target: m[2], is: "thread" };
  if ((m = b.match(/^not taken: your message to .*? \(agent ([\w-]+)\): /))) return { word: "message not taken", target: m[1], is: "thread", tone: "bad" };
  if ((m = b.match(/^sent your answer to ([\w-]+)$/))) return { word: "answered", target: m[1], is: "thread" };
  if ((m = b.match(/^removed the worktree on (\S+)$/))) return { word: "removed", target: m[1], is: "branch" };
  if ((m = b.match(/^merged (#\d+)/)) || (m = b.match(/^PR merged (#\d+): /)) || (m = b.match(/^the user merged (#\d+) /))) return { word: `merged ${m[1]}`, target: m[1], is: "pr", tone: "mended" };
  if ((m = b.match(/^the user archived ([\w-]+) /))) return { word: "archived", target: m[1], is: "thread" };
  if ((m = b.match(/^CI failed (#\d+): /))) return { word: "checks failed", target: m[1], is: "pr", tone: "bad" };
  // The first thread a line names is its own: its words may name another.
  if ((m = b.match(/^(failed|stalled|exited|lost): .*? \(agent ([\w-]+)\)/))) return { word: m[1] === "exited" || m[1] === "lost" ? "stopped without a report" : m[1], target: m[2], is: "thread", tone: "bad" };
  if ((m = b.match(/^DONE (done|blocked|failed): .*? \(agent ([\w-]+)\)/))) return { word: m[1] === "done" ? "reported done" : `reported ${m[1]}`, target: m[2], is: "thread", tone: m[1] === "done" ? "mended" : "bad" };
  if ((m = b.match(/^ASK from .+? \(agent ([\w-]+)\): /))) return { word: "asked the lead", target: m[1], is: "thread" };
  if ((m = b.match(/^refused (START|RELEASE|NUDGE|REPLY|ARCHIVE|REMOVE|MERGE|ASK merge|ASK archive) (\S+?): /))) {
    const verb = { START: "start", RELEASE: "release", NUDGE: "nudge", REPLY: "answer", ARCHIVE: "archive", REMOVE: "remove", MERGE: "merge", "ASK merge": "ask to merge", "ASK archive": "ask to archive" }[m[1]];
    return { word: `didn't ${verb}`, target: m[2], is: m[1] === "START" || m[1] === "RELEASE" || m[1] === "REMOVE" ? "branch" : /merge/i.test(m[1]) ? "pr" : "thread" };
  }
  return null;
}

/** "archived, archived, nudged" as "2 archived, nudged". */
function inWords(words: readonly string[]): string {
  const out: { word: string; n: number }[] = [];
  for (const word of words) {
    const last = out[out.length - 1];
    // A merge is said by the app and again by GitHub: once here.
    if (/^merged #/.test(word) ? out.some((o) => o.word === word) : false) continue;
    if (last?.word === word) last.n++;
    else out.push({ word, n: 1 });
  }
  return out.map((o) => (o.n > 1 ? `${o.n} ${o.word}` : o.word)).join(", ");
}

/** The log with each branch's rows as one, newest first. `lines` is every
 *  line the lead was sent; `main` the name of the project's main checkout,
 *  whose threads are each their own piece of work. */
export function logGroups(rows: readonly LogRow[], lines: readonly string[], o: { main?: string; name?: (agentId: string) => string | undefined } = {}): LogItem[] {
  const { branchOf, titleOf, mended } = workIndex(lines);
  const groups = new Map<string, { row: LogRow; step: NonNullable<ReturnType<typeof stepOf>> }[]>();
  const alone: LogRow[] = [];
  // A branch name used again, once what was on it has been removed, is new work.
  const round = new Map<string, { n: number; removed: boolean }>();
  // Oldest first, rows of one moment in the order they were said.
  for (const row of [...rows].sort((a, b) => a.at - b.at)) {
    const step = row.line ? stepOf(body(row.line)) : null;
    // A branch by its own name, a thread or a PR by the branch it's on.
    const branch = !step ? undefined : step.is === "branch" ? step.target : branchOf.get(step.target);
    const thread = row.thread ?? (step?.is === "thread" ? step.target : undefined);
    let key = !step ? null : branch !== undefined && branch !== o.main ? `w${branch}` : thread ? `t${thread}` : null;
    if (!step || !key) {
      alone.push(row);
      continue;
    }
    if (key[0] === "w") {
      const r = round.get(key) ?? { n: 1, removed: false };
      if (r.removed && (step.word === "started" || step.word === "queued")) round.set(key, { n: r.n + 1, removed: false });
      else round.set(key, { n: r.n, removed: r.removed || step.word === "removed" });
      const n = round.get(key)!.n;
      // A space, which no branch name has.
      if (n > 1) key = `${key} #${n}`;
    }
    groups.set(key, [...(groups.get(key) ?? []), { row, step }]);
  }
  const items: LogItem[] = alone.map((row) => ({ row, key: row.key, at: row.at }));
  for (const [key, mine] of groups) {
    const latest = mine[mine.length - 1].row;
    if (mine.length === 1) {
      items.push({ row: latest, key: latest.key, at: latest.at });
      continue;
    }
    // What's wrong, by the thread or PR it's wrong with: a merge puts all of
    // it right, a task's "done" its own.
    const wrong = new Set<string>();
    for (const { step } of mine) {
      if (step.tone === "bad") wrong.add(step.target);
      else if (step.tone === "mended" && step.is === "pr") wrong.clear();
      else if (step.tone === "mended") wrong.delete(step.target);
    }
    const bad = [...wrong].some((t) => !mended.has(t));
    const branch = key[0] === "w" ? key.slice(1).replace(/ #\d+$/, "") : null;
    const thread = mine.find((x) => x.row.thread)?.row.thread;
    const title = branch !== null ? (titleOf.get(branch) ?? branch) : ((thread && o.name?.(thread)) ?? key.slice(1));
    items.push({ key: `g${key}`, at: latest.at, group: { key, title, at: latest.at, steps: inWords(mine.map((x) => x.step.word)), bad, rows: mine.map((x) => x.row).reverse() } });
  }
  // Newest first; of one moment, as the log had them.
  const order = new Map(rows.map((r, i) => [r.key, i]));
  const place = (it: LogItem) => order.get("group" in it ? it.group.rows[0].key : it.row.key) ?? 0;
  return items.sort((a, b) => b.at - a.at || place(a) - place(b));
}

/** Refusals that left nothing undone (leadQuiet.ts): not counted. */
const NO_MATTER = /: (?:that thread is archived|no thread has that id|no worktree (?:on|at) \S+ in this project|#\d+ is already merged|.*don't ARCHIVE it again)$/;

/** What each kind of row counts, by what it's about: a PR that the app
 *  merged and GitHub then said merged is one. */
const COUNTED: [RegExp, (n: number) => string][] = [
  [/^(?:merged|PR merged|the user merged) (#\d+)/, (n) => `${n} merged`],
  [/^started (\S+) /, (n) => `${n} started`],
  [/^(?:failed|stalled|exited|lost|DONE (?:blocked|failed)): .*? \(agent ([\w-]+)\)|^CI failed (#\d+): /, (n) => `${n} failed or stalled`],
  [/^refused (.+?): /, (n) => `${n} refused`],
  [/^(?:archived|the user archived) ([\w-]+)/, (n) => `${n} archived`],
  [/^removed the worktree on (\S+)$/, (n) => `${n} ${n === 1 ? "worktree" : "worktrees"} removed`],
];

/** What the log's rows since `since` (ms) come to, in a line: "4 merged, 1
 *  failed or stalled, 9 archived". "" when nothing counted happened. */
export function tally(rows: readonly LogRow[], since: number): string {
  const seen = COUNTED.map(() => new Set<string>());
  for (const r of rows) {
    if (r.at < since || !r.line) continue;
    const b = body(r.line);
    if (NO_MATTER.test(b)) continue;
    COUNTED.some(([re], at) => {
      const m = b.match(re);
      if (m) seen[at].add(m[1] ?? m[2]);
      return !!m;
    });
  }
  return COUNTED.flatMap(([, say], i) => (seen[i].size ? [say(seen[i].size)] : [])).join(", ");
}
