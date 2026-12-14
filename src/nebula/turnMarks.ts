// What a thread's latest turn did, as a few small marks rather than a
// sentence, for a row with no room for one (the Inbox): failures first, then
// how its tests went, how far its git work got, how many files it edited and
// how many of its commands failed. Each mark carries its words for a tooltip
// and a screen reader. Read from the same summary as the turn line's sentence
// (turnsummary.ts). Kept free of the app so its tests run under plain Node.
import { BUILDS, LINTS, TESTS, gitAction, summarize, type Command, type Turn } from "./turnsummary.ts";

export type TurnMark =
  /** A check that ran: tests, or a build or lint that broke. `tone` null: still running. */
  | { kind: "check"; check: "tests" | "build" | "lint"; tone: "good" | "bad" | null; label: string }
  /** The furthest its git work got. */
  | { kind: "git"; step: "committed" | "pushed" | "pr" | "merged"; label: string }
  | { kind: "edited"; n: number; label: string }
  /** Commands other than checks and git, when some of them failed. */
  | { kind: "commands"; n: number; failed: number; label: string }
  | { kind: "ask"; label: string }
  | { kind: "stopped"; label: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The last run of a kind of check, as a mark; a passing build or lint is
 *  the norm and goes unsaid. */
function checkMark(commands: Command[], kind: RegExp, check: "tests" | "build" | "lint"): TurnMark | null {
  const last = [...commands].reverse().find((c) => kind.test(c.command));
  if (!last) return null;
  const name = { tests: "Tests", build: "Build", lint: "Lint" }[check];
  if (last.ok === true && check !== "tests") return null;
  const tone = last.ok === null ? null : last.ok ? "good" : "bad";
  const label = tone === null ? `Running ${name.toLowerCase()}` : `${name} ${tone === "good" ? "passed" : "failed"}`;
  return { kind: "check", check, tone, label };
}

/** Furthest first: a push implies the commit before it. */
const GIT_STEPS: { step: "merged" | "pr" | "pushed" | "committed"; said: string }[] = [
  { step: "merged", said: "Merged a PR" },
  { step: "pr", said: "Opened a PR" },
  { step: "pushed", said: "Pushed" },
  { step: "committed", said: "Committed" },
];

/** `turn`'s marks, for a thread whose checkout is at `root`, in the order
 *  they're shown. `waiting`: it's waiting on you now. */
export function turnMarks(turn: Turn, root: string, waiting = false): TurnMark[] {
  const s = summarize(turn, root, waiting);
  const marks: TurnMark[] = [];
  if (s.asking) marks.push({ kind: "ask", label: "Asking you something" });
  if (turn.interrupted) marks.push({ kind: "stopped", label: "Stopped by you" });
  const checks = [checkMark(s.commands, BUILDS, "build"), checkMark(s.commands, LINTS, "lint"), checkMark(s.commands, TESTS, "tests")].filter(
    (m): m is TurnMark => m !== null,
  );
  // What broke comes before what passed.
  marks.push(...checks.filter((m) => m.kind === "check" && m.tone === "bad"), ...checks.filter((m) => m.kind === "check" && m.tone !== "bad"));
  const did = new Set(s.commands.filter((c) => c.ok !== false).map((c) => gitAction(c.command)));
  const git = GIT_STEPS.find((g) => did.has(g.said));
  if (git) marks.push({ kind: "git", step: git.step, label: git.said });
  if (s.edited.length) marks.push({ kind: "edited", n: s.edited.length, label: `Edited ${plural(s.edited.length, "file")}` });
  const plain = s.commands.filter((c) => ![TESTS, BUILDS, LINTS].some((k) => k.test(c.command)) && !gitAction(c.command));
  // Commands that worked are the usual run of a turn: only failures say so.
  const failed = plain.filter((c) => c.ok === false).length;
  if (failed) marks.push({ kind: "commands", n: plain.length, failed, label: `Ran ${plural(plain.length, "command")}, ${failed} failed` });
  return marks;
}
