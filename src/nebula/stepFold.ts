// The work of the turn under way, kept short: once it has 3 or more runs of
// steps, all but the latest fold behind one "› 12 earlier steps" line, and
// what failed in a run reads as one warning line. Kept free of the app so its
// tests run under plain Node.

import { EDITS, failedStep, stepsSentence, toolName, type Entry, type TStep } from "./transcript.ts";

/** Runs of steps a turn needs before its earlier ones fold. */
const FOLD_FROM = 3;

export interface EarlierSteps {
  /** The prompt the turn starts at: the fold is this turn's. */
  prompt: number;
  /** The entries behind the line: the earlier runs, and what was said
   *  between them. */
  hidden: number[];
  /** The latest run, which stays open; the line sits above it. */
  at: number;
  /** How many tool calls the hidden runs made. */
  steps: number;
}

/** The fold over the last turn's earlier runs of steps, while it's under way
 *  (`live`) and has 3 or more. A finished turn has Worked for's fold instead. */
export function earlierSteps(entries: Entry[], live: boolean): EarlierSteps | null {
  if (!live) return null;
  let from = entries.length;
  while (from > 0 && entries[from - 1].kind !== "you") from--;
  if (from === 0) return null;
  const turn = entries.slice(from);
  const runs = turn.flatMap((e, i) => (e.kind === "steps" ? [i] : []));
  if (runs.length < FOLD_FROM) return null;
  const last = runs[runs.length - 1];
  const hidden = turn.slice(runs[0], last);
  return {
    prompt: entries[from - 1].n,
    hidden: hidden.map((e) => e.n),
    at: turn[last].n,
    steps: hidden.reduce((k, e) => k + (e.kind === "steps" ? e.steps.length : 0), 0),
  };
}

/** "12 earlier steps", which the line draws after its "›". */
export const earlierLine = (steps: number) => `${steps} earlier ${steps === 1 ? "step" : "steps"}`;

/** Tools the run's sentence says in words of their own. */
const SAID = new Set(["Bash", "WebFetch", "WebSearch", "Agent", "Task"]);
const base = (p: string) => p.split("/").pop() || p;

/** A command in a few words: its first part, up to its first flag
 *  ("gh pr view 436 --json state; git fetch" is "gh pr view 436"). */
function briefly(command: string): string {
  const said = command.split(/\s*(?:;|&&|\|)\s*/)[0].replace(/\s+-.*$/, "").trim() || command;
  return said.length > 40 ? `${said.slice(0, 39).trimEnd()}…` : said;
}

/** One failed call in a few words: "npm test", "read cart.ts". */
function oneCall(s: TStep): string {
  if (s.tool === "Bash") return briefly(stepsSentence([s]).replace(/^Ran /, ""));
  if (s.tool === "Read") return `read ${base(s.target)}`;
  if (!SAID.has(s.tool) && !EDITS.has(s.tool)) return `used ${toolName(s.tool)}`;
  const said = stepsSentence([s]);
  return said[0].toLowerCase() + said.slice(1);
}

/** A run's warning line: what's said in the error colour, and what it names. */
export interface Warning {
  count: string;
  what: string;
}

/** How a run of steps reads folded: a sentence for the calls that didn't
 *  fail ("Read 3 files, ran a command"), and one warning line for those that
 *  did: how many, and up to two of them by name ("Failed", "npm test"). The
 *  line opens to the rest. A run where every call failed is only its warning;
 *  a call Stop cut short didn't fail. */
export function runLines(steps: TStep[], live: boolean): { say: string | null; warn: Warning | null } {
  const failed = steps.filter(failedStep);
  const rest = steps.filter((s) => !failedStep(s));
  const say = rest.length ? stepsSentence(rest, live) : null;
  if (!failed.length) return { say, warn: null };
  const named = failed.slice(0, 2).map(oneCall);
  if (failed.length > 2) named.push(`${failed.length - 2} more`);
  return { say, warn: { count: failed.length === 1 ? "Failed" : `${failed.length} failed`, what: named.join(", ") } };
}
