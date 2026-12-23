// What a busy project's lines come to before a lead reads them. A dozen
// threads make a line each time one ends a turn, opens a PR, goes green,
// merges and says it's safe to close, and the app adds one for each action
// line it carried out: here they become one line per thread with where it is
// now, and one per kind of thing the app did. Only routine lines are touched.
// A failure, a question, an answer of yours and anything this file can't read
// pass as they are, where they were. Every line it makes is one the chat and
// the phone already read (unfold() gives the lines it was made from). Kept
// free of the app, with nothing imported, so its tests run under plain Node.

const PREFIX = "[observatory] ";
/** As lead.ts MAX_LINE: no line it makes is longer. */
const MAX = 300;

type State = "finished" | "needs you" | "safe to close";
type PrKind = "PR opened" | "CI passed" | "PR merged";

interface EventLine {
  kind: State | PrKind;
  pr?: number;
  /** `<title> on <branch> (agent <id>)[ <url>]`, as written. */
  about: string;
  branch: string;
  agent: string;
  need: string;
}

// The first ` on <branch> (agent <id>)` is the line's own: a need may name another thread.
const EVENT = /^(finished|needs you|safe to close|PR opened|CI passed|PR merged)(?: #(\d+))?: (.*? on (\S+) \(agent ([\w-]+)\)(?: https?:\/\/\S+)?)(?:: (.*))?$/;
const STATES: readonly string[] = ["finished", "needs you", "safe to close"];
const RANK: Record<PrKind, number> = { "PR opened": 0, "CI passed": 1, "PR merged": 2 };
const isState = (e: EventLine): e is EventLine & { kind: State } => STATES.includes(e.kind);

const body = (line: string) => (line.startsWith(PREFIX) ? line.slice(PREFIX.length) : null);

function eventOf(line: string): EventLine | null {
  const m = body(line)?.match(EVENT);
  if (!m) return null;
  const kind = m[1] as EventLine["kind"];
  // A PR's line names its PR, and a thread's has none.
  if (STATES.includes(kind) === (m[2] !== undefined)) return null;
  return { kind, ...(m[2] ? { pr: Number(m[2]) } : {}), about: m[3], branch: m[4], agent: m[5], need: m[6] ?? "" };
}

/** What a thread's line says after its thread, so that it can't be read as
 *  a turn said together with a PR ("…: and finished: …", which only this
 *  file writes): a summary that happens to open that way gets a capital. */
export const ownWords = (need: string) => need.replace(/\s+/g, " ").trim().replace(/^and (?=(?:finished|needs you|safe to close)(?::|$))/, "And ");

const write = (kind: string, pr: number | undefined, about: string, need: string) =>
  `${PREFIX}${kind}${pr === undefined ? "" : ` #${pr}`}: ${about}${need ? `: ${need}` : ""}`;

/** A PR's line that says nothing of its own after its thread (the app's
 *  words, or none): all it can lose by being said with the thread's turn. */
const plain = (pr: EventLine) => !pr.need || pr.need === "merged" || pr.need === "every check passed";

// ---- what the app did, several to a line ----

/** What the app says it did with one action line, and how several read. */
const DID: { one: RegExp; many: RegExp; write: (items: string[], why: string) => string }[] = [
  { one: /^archived ([\w-]+)$/, many: /^archived ([\w-]+(?:, [\w-]+)+)$/, write: (x) => `archived ${x.join(", ")}` },
  { one: /^nudged ([\w-]+)$/, many: /^nudged ([\w-]+(?:, [\w-]+)+)$/, write: (x) => `nudged ${x.join(", ")}` },
  { one: /^merged (#\d+)$/, many: /^merged (#\d+(?:, #\d+)+)$/, write: (x) => `merged ${x.join(", ")}` },
  { one: /^removed the worktree on ([^\s,]+)$/, many: /^removed the worktrees on ([^\s,]+(?:, [^\s,]+)+)$/, write: (x) => `removed the ${x.length > 1 ? "worktrees" : "worktree"} on ${x.join(", ")}` },
  // The same refusal of several: "that thread is archived", four times over.
  { one: /^refused ARCHIVE ([\w-]+): (.+)$/, many: /^refused ARCHIVE ([\w-]+(?:, [\w-]+)+): (.+)$/, write: (x, why) => `refused ARCHIVE ${x.join(", ")}: ${why}` },
  { one: /^refused REMOVE ([^\s,]+): (.+)$/, many: /^refused REMOVE ([^\s,]+(?:, [^\s,]+)+): (.+)$/, write: (x, why) => `refused REMOVE ${x.join(", ")}: ${why}` },
];

/** What the app did that is no trouble either, and isn't said together. */
const CALM = /^(?:started|queued|sent your answer to|reported the bug to|passed to|merged #\d+, which was labelled hold) /;

interface Did {
  /** Which of DID, and the refusal's reason: lines alike in both fold. */
  key: string;
  at: number;
  item: string;
  why: string;
}

function didOf(line: string): Did | null {
  const b = body(line);
  if (b === null || line.length >= MAX) return null;
  for (let at = 0; at < DID.length; at++) {
    const m = b.match(DID[at].one);
    if (m) return { key: `${at}|${m[2] ?? ""}`, at, item: m[1], why: m[2] ?? "" };
  }
  return null;
}

/** A line of this file's making as the lines it was made from; any other
 *  line as itself. What reads a lead's lines (the chat, the desk's log) goes
 *  through this, so it reads one grammar. */
export function unfold(line: string): string[] {
  const b = body(line);
  if (b === null) return [line];
  for (const d of DID) {
    const m = b.match(d.many);
    if (m) return m[1].split(", ").map((item) => `${PREFIX}${d.write([item], m[2] ?? "")}`);
  }
  const e = eventOf(line);
  const also = e && !isState(e) ? e.need.match(/^and (finished|needs you|safe to close)(?:: (.*))?$/) : null;
  if (!e || !also) return [line];
  return [write(e.kind, e.pr, e.about, ""), write(also[1], undefined, e.about.replace(/ https?:\/\/\S+$/, ""), also[2] ?? "")];
}

// ---- what no longer needs saying ----

/** `lines` without the routine ones that a later line has overtaken:
 *  - of a thread's `finished`, `needs you` and `safe to close`, its latest;
 *  - of a PR's `PR opened`, `CI passed` and `PR merged`, the furthest along,
 *    and no `CI passed` from before its checks failed;
 *  - no `finished` from before the thread's own DONE report;
 *  - nothing of a thread's turns from before the lead archived it, or
 *    removed its worktree;
 *  - no `merged #12` beside the `PR merged #12` that says the same.
 *  Only ever drops lines, and only for a line that comes after them, so it
 *  can run over the same ones again. */
export function overtaken(lines: readonly string[]): string[] {
  const events = lines.map(eventOf);
  const drop = new Set<number>();
  const lastState = new Map<string, number>();
  const bestPr = new Map<number, number>();
  const mergedPrs = new Set<number>();
  events.forEach((e, i) => {
    if (!e) return;
    if (isState(e)) {
      const was = lastState.get(e.agent);
      if (was !== undefined) drop.add(was);
      lastState.set(e.agent, i);
      return;
    }
    if (e.kind === "PR merged") mergedPrs.add(e.pr!);
    const was = bestPr.get(e.pr!);
    const kept = was !== undefined && RANK[events[was]!.kind as PrKind] > RANK[e.kind as PrKind] ? was : i;
    if (was !== undefined) drop.add(kept === i ? was : i);
    bestPr.set(e.pr!, kept);
  });
  lines.forEach((line, i) => {
    const b = body(line);
    if (b === null || events[i]) return;
    let m: RegExpMatchArray | null;
    const before = (gone: (e: EventLine) => boolean) => events.forEach((e, j) => j < i && e && gone(e) && drop.add(j));
    if ((m = b.match(/^CI failed #(\d+): /))) before((e) => e.kind === "CI passed" && e.pr === Number(m![1]));
    else if ((m = b.match(/^DONE (?:done|blocked|failed): .*? \(agent ([\w-]+)\)/))) before((e) => e.kind === "finished" && e.agent === m![1]);
    else if ((m = b.match(/^(?:archived|the user archived) ([\w-]+)(?: \(your ASK\))?$/))) before((e) => isState(e) && e.agent === m![1]);
    else if ((m = b.match(/^removed the worktree on (\S+)$/))) before((e) => isState(e) && e.branch === m![1]);
    else if ((m = b.match(/^merged #(\d+)$/)) && mergedPrs.has(Number(m[1]))) drop.add(i);
  });
  return lines.filter((_, i) => !drop.has(i));
}

// ---- one line per thread, one per kind of thing done ----

/** The lines a lead is sent, from the ones that piled up for it: what's
 *  overtaken dropped, a thread's PR and its last turn said on one line
 *  ("PR merged #12: … : and safe to close"), and what the app did with
 *  several action lines said once ("archived a1, a2, a3"), where the first
 *  of them stood: a line about what came after still comes after, and
 *  nothing is said together across a failure or a question. Two lines
 *  stay two when one would be too long, or would lose what the PR's said.
 *  Of a thread's turns the latest counts, here as everywhere: joined with a
 *  later turn, a PR's line no longer carries an earlier one's summary. */
export function digest(lines: readonly string[]): string[] {
  const kept = overtaken(lines.flatMap(unfold));
  const events = kept.map(eventOf);
  const out: (string | null)[] = [...kept];
  // How many lines that aren't routine (a failure, a question, an answer)
  // come before each: nothing is said together, or moved, across one.
  let broke = 0;
  const span = kept.map((line, i) => (!events[i] && !didOf(line) && body(line) !== null && !CALM.test(body(line)!) ? broke++ : broke));
  // A thread's PR line and its state line, said together at the later one.
  const prAt = new Map<string, number>();
  events.forEach((e, i) => e && !isState(e) && prAt.set(e.agent, i));
  events.forEach((e, i) => {
    const p = e && isState(e) ? prAt.get(e.agent) : undefined;
    const pr = p === undefined ? null : events[p]!;
    // Said together when the PR's line has nothing of its own to lose: the
    // app's words, or the very words of the turn it's joined with.
    if (!e || !pr || span[i] !== span[p!] || !(plain(pr) || pr.need === e.need)) return;
    const both = write(pr.kind, pr.pr, pr.about, `and ${e.kind}${e.need ? `: ${e.need}` : ""}`);
    if (both.length > MAX) return;
    out[Math.max(i, p!)] = both;
    out[Math.min(i, p!)] = null;
  });
  // The same thing done several times, said at the first of them.
  const groups = new Map<string, { at: number; why: string; items: string[]; where: number[]; last: Map<string, number> }>();
  // Not across a line that isn't routine: what was done after a failure
  // stays after it.
  kept.forEach((line, i) => {
    const d = out[i] === null ? null : didOf(line);
    if (!d) return;
    const key = `${span[i]}|${d.key}`;
    const g = groups.get(key) ?? { at: d.at, why: d.why, items: [], where: [], last: new Map<string, number>() };
    groups.set(key, g);
    const was = g.last.get(d.item);
    g.last.set(d.item, i);
    if (was !== undefined) {
      // Said again with nothing of a thread's, or of yours, in between: once is enough.
      // Done again after a turn (nudged, it finished, nudged): that stays
      // where it was done.
      if (!kept.slice(was + 1, i).some((l, j) => events[was + 1 + j] || body(l) === null)) out[i] = null;
      return;
    }
    g.items.push(d.item);
    g.where.push(i);
  });
  const extra = new Map<number, string[]>();
  for (const g of groups.values()) {
    if (g.where.length < 2) continue;
    const said: string[] = [];
    let items: string[] = [];
    for (const item of g.items) {
      if (items.length && PREFIX.length + DID[g.at].write([...items, item], g.why).length > MAX) {
        said.push(PREFIX + DID[g.at].write(items, g.why));
        items = [];
      }
      items.push(item);
    }
    said.push(PREFIX + DID[g.at].write(items, g.why));
    for (const i of g.where) out[i] = null;
    extra.set(g.where[0], said);
  }
  return out.flatMap((line, i) => extra.get(i) ?? (line === null ? [] : [line]));
}

/** A message for a lead, its lines digested. Your own words, and the rules
 *  that run over lines of their own, are left as they are. */
export const digestText = (text: string) => digest(text.split("\n")).join("\n");
