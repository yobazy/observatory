// Reading the action lines out of a lead's reply (S28): the ones the app can
// carry out, and the ones that were meant as one but can't be read, which
// are refused with how to write them rather than dropped. Kept out of
// leadActions.ts, which re-exports it, and free of the app so its tests run
// under plain Node.
import type { LeadAction } from "./leadActions.ts";

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** Whether a line is inside a code block, read line by line: "fence" for one
 *  that opens or closes it. A block ends at a bare fence of its own kind, at
 *  least as long as the one that opened it, so one can show another. */
function fences(): (raw: string) => "in" | "out" | "fence" {
  let open: string | null = null;
  return (raw) => {
    const m = raw.match(FENCE);
    if (open === null) {
      if (!m) return "out";
      open = m[1];
      return "fence";
    }
    if (!m || m[1][0] !== open[0] || m[1].length < open.length || m[2].trim()) return "in";
    open = null;
    return "fence";
  };
}
// A line may sit in a list ("- START …"); the keywords are case-sensitive.
const LEAD_IN = /^\s*(?:[-*•]\s+)?/;
const START = /^START (\S+): (\S.*)$/;
const NUDGE = /^NUDGE ([\w-]+): (\S.*)$/;
const REPLY = /^REPLY ([\w-]+): (\S.*)$/;
const ASK_MERGE = /^ASK merge #(\d+): (\S.*)$/;
const ASK_ARCHIVE = /^ASK archive ([\w-]+): (\S.*)$/;
const PASS = /^PASS ([^:]*\S): (\S.*)$/;
const ARCHIVE = /^ARCHIVE ([\w-]+): (\S.*)$/;
// A worktree goes by its name, or by its folder's path, spaces and all.
const REMOVE = /^REMOVE (\S+|~?\/[^:]*[^:\s]): (\S.*)$/;
const MERGE = /^MERGE #(\d+): (\S.*)$/;
const RELEASE = /^RELEASE (\S+): (\S.*)$/;
const REPORT = /^REPORT:?\s+(\S.*)$/;

/** A branch name git takes, more or less: no spaces, no `..`, not starting
 *  with `-` or `/`, not ending with `/`, `.` or `.lock`. */
export function validBranch(b: string): boolean {
  return (
    /^[\w./-]+$/.test(b) && !b.startsWith("-") && !b.startsWith("/") && !b.includes("..") && !/(\/|\.|\.lock)$/.test(b) && !b.includes("//")
  );
}

const isPath = (s: string) => /^~?\//.test(s);

/** A PR's number: one that can be counted, so two aren't taken for one. */
const pr = (digits: string) => Number(digits) > 0 && Number.isSafeInteger(Number(digits));

/** A whole, well-formed action line, or null. */
function readLine(line: string): LeadAction | null {
  let m: RegExpMatchArray | null;
  if ((m = line.match(START))) return validBranch(m[1]) ? { kind: "start", branch: m[1], brief: m[2].trim() } : null;
  if ((m = line.match(NUDGE))) return { kind: "nudge", agentId: m[1], message: m[2].trim() };
  if ((m = line.match(REPLY))) return { kind: "reply", agentId: m[1], answer: m[2].trim() };
  if ((m = line.match(ASK_MERGE))) return pr(m[1]) ? { kind: "ask", what: "merge", pr: Number(m[1]), why: m[2].trim() } : null;
  if ((m = line.match(ASK_ARCHIVE))) return { kind: "ask", what: "archive", agentId: m[1], why: m[2].trim() };
  if ((m = line.match(PASS))) return { kind: "pass", project: m[1].trim(), brief: m[2].trim() };
  if ((m = line.match(ARCHIVE))) return { kind: "archive", agentId: m[1], why: m[2].trim() };
  if ((m = line.match(REMOVE))) return validBranch(m[1]) || isPath(m[1]) ? { kind: "remove", branch: m[1], why: m[2].trim() } : null;
  if ((m = line.match(MERGE))) return pr(m[1]) ? { kind: "merge", pr: Number(m[1]), why: m[2].trim() } : null;
  if ((m = line.match(RELEASE))) return validBranch(m[1]) ? { kind: "release", branch: m[1], brief: m[2].trim() } : null;
  if ((m = line.match(REPORT))) return { kind: "report", text: m[1].trim() };
  return null;
}

// One line for several, when the reason is one: "ARCHIVE a1, a2: merged".
const SEVERAL = /^(ARCHIVE|MERGE|REMOVE) ([^:]+?): (\S.*)$/;
const ONE = { ARCHIVE: /^[\w-]+$/, MERGE: /^#\d+$/, REMOVE: /^[^\s,~/][^\s,]*$/ };

/** A line that names several threads, PRs or branches, as a line for each;
 *  any other line as itself, and so is a list with anything in it that
 *  isn't one of them: all of a line is carried out, or none of it. */
function each(line: string): string[] {
  const m = line.match(SEVERAL);
  const items = m?.[2].split(/,\s*/) ?? [];
  if (!m || items.length < 2 || !items.every((x) => ONE[m[1] as keyof typeof ONE].test(x))) return [line];
  // More of the list after the reason, however it's joined on ("MERGE #1,
  // #2: ok, and #3: ok"): not one list, and none of it is carried out.
  if (listedIn(m[3], TARGET[m[1] as keyof typeof TARGET], m[1] === "REMOVE")) return [line];
  // Named twice, done once: #7 and #07 are one PR.
  const once = new Map(items.map((x) => [x.replace(/^#0+(?=\d)/, "#"), x]));
  const lines = [...once.values()].map((x) => `${m[1]} ${x}: ${m[3]}`);
  return lines.every(readLine) ? lines : [line];
}

/** What can only be a thread's id or a PR's number, written any way: words
 *  like "done" or "later" aren't. A branch can be any word. */
const TARGET = {
  ARCHIVE: (x: string) => /^[\w-]+$/.test(x) && /\d/.test(x),
  MERGE: (x: string) => /^#?\d+$/.test(x),
  REMOVE: (x: string) => validBranch(x),
};
const WRAP = /^(?:[("'`[<*—–-]|PR(?=#?\d))+|[)"'`\]>*]+$/gi;

/** Whether a reason names, past its first word, something `is` a target
 *  for, with a colon and a space after it, wrapped or glued to the
 *  punctuation before it ("ok,#3: ok", "ok (#3): ok"). */
function listedIn(reason: string, is: (x: string) => boolean, dots: boolean): boolean {
  for (let at = reason.indexOf(": "); at >= 0; at = reason.indexOf(": ", at + 2)) {
    const from = reason.lastIndexOf(" ", at) + 1;
    const word = reason.slice(from, at).replace(WRAP, "");
    // A branch may hold dots; a number or an id doesn't.
    const tail = word.slice(Math.max(word.lastIndexOf(","), word.lastIndexOf(";"), dots ? -1 : word.lastIndexOf(".")) + 1).replace(WRAP, "");
    // The reason's own first word may be anything ("#3: …" opens a reason).
    if (from ? is(word) || is(tail) : tail !== word && is(tail)) return true;
  }
  return false;
}

/** Where a list ends: at its reason, however that was set off. */
const LIST_END = /:|\s[-–—]\s|\s\(/;

/** Whether a line that wasn't read was meant as a list for ARCHIVE, MERGE or
 *  REMOVE: after the keyword, pieces between commas (the last may be "x and
 *  y") of which the first is one word, the second is a thread, a PR or a
 *  branch, and so is the first or the third; with or without quotes,
 *  backticks, bold, or a word like "PRs" before them. A sentence that only
 *  starts with the keyword rarely has two such pieces side by side. */
function meantList(line: string): keyof typeof TARGET | null {
  const verb = (["ARCHIVE", "MERGE", "REMOVE"] as const).find((k) => line.startsWith(`${k} `));
  if (!verb) return null;
  const rest = line.slice(verb.length + 1).replace(/\s+/g, " ");
  const end = rest.search(LIST_END);
  const commas = (end < 0 ? rest : rest.slice(0, end)).split(",");
  if (commas.length < 2) return null;
  const pieces = [...commas.slice(0, -1), ...commas[commas.length - 1].split(/ and | ?& ?/)].map((x, i) => x.replace(/[`"'“”‘’<>[\]]|\*\*|__/g, "").trim().replace(i ? /^PR ?(?=#?\d)/i : /^(?:PRs? ?(?=#?\d)|(?:PRs|threads|agents|worktrees|branches) (?=\S))/i, ""));
  const is = (i: number) => pieces[i] !== undefined && TARGET[verb](pieces[i]);
  return pieces[0] && !pieces[0].includes(" ") && is(1) && (is(0) || is(2)) ? verb : null;
}

/** How each action is written. */
const FORMS: [keyword: string, form: string][] = [
  ["START", "START <branch>: <brief>"],
  ["NUDGE", "NUDGE <agent id>: <message>"],
  ["REPLY", "REPLY <agent id>: <answer>"],
  ["ASK merge", "ASK merge #<number>: <why>"],
  ["ASK archive", "ASK archive <agent id>: <why>"],
  ["PASS", "PASS <project name>: <brief>"],
  ["ARCHIVE", "ARCHIVE <agent id>: <why>"],
  ["REMOVE", "REMOVE <branch or worktree path>: <why>"],
  ["MERGE", "MERGE #<number>: <why>"],
  ["RELEASE", "RELEASE <branch>: <brief>"],
  ["REPORT", "REPORT: <what went wrong>"],
];

/** What follows the keyword of a line meant as an action: up to three words
 *  and a colon, or one word and nothing more, or a dash or a bracket where the
 *  colon goes. A sentence that only starts with the keyword ("MERGE #12 was
 *  refused because…") isn't one: refusing it would have the lead explain
 *  itself in another, over and over. */
const MEANT = /^(?:\s*(?:\S+ ){0,2}[^\s:]*:(?:\s|$)|\s+\S+$|\s+#?\S+\s+(?:[-–—]\s|\()|:)/;

/** How a line meant as an action should have been written, or null for
 *  plain words. */
function unreadable(line: string): string | null {
  const form = FORMS.find(([k]) => line.startsWith(k) && MEANT.test(line.slice(k.length)) && !/^\w/.test(line.slice(k.length)))?.[1];
  if (form) return `write it as ${form}`;
  const several = (v: string) => `write it as ${FORMS.find(([k]) => k === v)![1]}, or with several between commas and nothing else`;
  // A list that wasn't read: meant as an action, and none of it was carried out.
  const list = meantList(line);
  if (list) return several(list);
  const bare = line.replace(/^\d+[.)]\s+/, "").replace(/\*\*|__/g, "");
  if (bare === line) return null;
  if (each(bare).every(readLine)) return "write it at the start of its line, with no number or bold";
  const inside = meantList(bare);
  return inside ? several(inside) : null;
}

/** Every action line in a reply, in order: anywhere in it, outside code
 *  fences. A line meant as one that can't be read comes as `unread`, with
 *  why, so the lead hears of it. */
export function parseActions(text: string): LeadAction[] {
  const out: LeadAction[] = [];
  // The lines since the last fence opened, in case nothing closes it.
  let fenced: string[] | null = null;
  const at = fences();
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const where = at(raw);
    if (where === "fence") {
      fenced = fenced ? null : [];
      continue;
    }
    const line = raw.replace(LEAD_IN, "").trimEnd();
    if (fenced) {
      fenced.push(line);
      continue;
    }
    for (const one of each(line)) {
      const a = readLine(one);
      const why = a ? null : unreadable(one);
      if (a) out.push(a);
      else if (why) out.push({ kind: "unread", line: one, why });
    }
  }
  for (const line of fenced ?? [])
    if (each(line).every(readLine)) out.push({ kind: "unread", line, why: "write it outside a code block (one above it never closes)" });
  return out;
}

/** Whether a line (outside a code fence) is an action line parseActions()
 *  would read, well-formed or not: the chat (S29) leaves them out of the
 *  lead's words. */
const ACTION_LINE = /^(?:(?:START \S+|NUDGE \S+|REPLY \S+|ASK (?:merge|archive) \S+|PASS [^:]+|ARCHIVE \S+|REMOVE (?:\S+|~?\/[^:]+)|MERGE \S+|RELEASE \S+):|REPORT:?\s+\S|NOW: |SETTLED \S)/;

/** A reply without its action lines, for the chat's bubble: the lines a
 *  code fence holds stay, as parseActions() leaves them too. */
export function withoutActions(text: string): string {
  const out: string[] = [];
  const at = fences();
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(LEAD_IN, "");
    // And a list that's carried out; one that isn't stays in the lead's words.
    if (at(raw) === "out" && (ACTION_LINE.test(line) || each(line.trimEnd())[0] !== line.trimEnd())) continue;
    out.push(raw);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** How many of a reply's lines ask you something (for the pet's call). */
export const askLines = (text: string) => parseActions(text).filter((a) => a.kind === "ask").length;
