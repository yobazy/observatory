// Your week (S181): what the machine that holds the metrics counted and what
// its weekly review suggests (src-tauri/src/week/), in words, for the desktop
// and the phone. Pure, tested in tests/week.test.mjs.
import { durationText } from "./metricsSchema.ts";

export type Unit = "time" | "share" | "perDay";
export type Moved = "better" | "worse" | "same" | "tooFew";
export type Choice = "picked" | "rejected";

export interface WeekLine {
  id: string;
  what: string;
  unit: Unit;
  value: number | null;
  before: number | null;
  cases: number;
  moved: Moved;
}

export interface WeekChange {
  file: string;
  /** What goes, and what comes in its place; no `old`: at the file's end. */
  old: string;
  new: string;
  /** The project whose file it is; null for your own. */
  project: string | null;
  applied: number | null;
  /** Put back as it was. */
  reverted?: number | null;
}

/** Its number before it shipped and after, as many weeks each. */
export interface WeekCheck {
  at: number;
  weeks: number;
  moved: Moved;
  was: number | null;
  is: number | null;
  seen: boolean;
}

export interface WeekSuggestion {
  id: string;
  title: string;
  why: string;
  gain: string;
  which: { id: string; agent: string | null };
  was: number;
  cases: number;
  evidence: { id: string; kind: string; text: string }[];
  change: WeekChange | null;
  /** Written by an agent that had read what you wrote. */
  own?: boolean;
  chose: Choice | null;
  /** In use since, by a merge or because you said so. */
  shipped?: number | null;
  check?: WeekCheck | null;
  /** What came of the tries before this one. */
  tries?: WeekCheck[];
}

export interface WeekReview {
  at: number;
  end: "read" | "quiet" | "tooLittle" | "failed";
  say: string;
  read: { tasks: number; events: number; moments: number; messages: number };
  suggestions: WeekSuggestion[];
  seen: boolean;
}

export interface WeekSettings {
  on: boolean;
  talk: boolean;
  projects: string[];
}

export interface Week {
  at: number;
  lines: WeekLine[];
  /** Every number a suggestion can be about, by its id. */
  names?: Record<string, { what: string; unit: Unit }>;
  settings: WeekSettings;
  /** The projects on the machine it runs on, by their folder. */
  projects: string[];
  running: boolean;
  /** The newest first. */
  reviews: WeekReview[];
}

export type WeekDo =
  | { do: "set"; settings: WeekSettings }
  | { do: "run" }
  | { do: "seen" }
  | { do: "choose"; id: string; choice: Choice | null }
  | { do: "apply" | "revert" | "shipped"; id: string };

/** The answer, or null when it isn't one (an older server). */
export function readWeek(v: unknown): Week | null {
  const w = v as Week | null;
  return w && typeof w === "object" && Array.isArray(w.lines) && Array.isArray(w.reviews) && !!w.settings ? { ...w, projects: Array.isArray(w.projects) ? w.projects : [] } : null;
}

/** "9h 10m", "43%", "5.9 a day". */
export function valueText(unit: Unit, v: number | null): string {
  if (v === null) return "–";
  if (unit === "time") return durationText(v);
  return unit === "share" ? `${Math.round(v * 100)}%` : `${v < 10 ? Math.round(v * 10) / 10 : Math.round(v)} a day`;
}

const RANK: Record<Moved, number> = { worse: 0, better: 1, same: 2, tooFew: 3 };

/** The numbers to read: what got worse, then better, then a few as usual. */
export function weekLines(lines: WeekLine[], most = 6): WeekLine[] {
  const steady = lines.filter((l) => l.value || l.before);
  return [...steady].sort((a, b) => RANK[a.moved] - RANK[b.moved]).slice(0, most);
}

export function movedText(l: WeekLine): string {
  if (l.before === null) return "nothing to compare with yet";
  const was = `${valueText(l.unit, l.before)} the week before`;
  if (l.moved === "tooFew") return `${was}, too few to tell`;
  // "8.3 a day, about as before (107 a day)": the days differ too much among
  // themselves for the change to mean anything, which isn't the same number.
  if (l.moved === "same" && farApart(l)) return `${was}, too uneven to tell`;
  return l.moved === "same" ? `about as before (${valueText(l.unit, l.before)})` : `${l.moved}, ${was}`;
}

/** Half as much again, either way; a share by 10 points. */
function farApart({ unit, value, before }: WeekLine): boolean {
  if (value === null || before === null) return false;
  if (unit === "share") return Math.abs(value - before) >= 0.1;
  return Math.max(value, before) >= 1.5 * Math.min(value, before) && valueText(unit, value) !== valueText(unit, before);
}

const day = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });

/** "Dec 14 to Dec 21": the days a review read. */
export const daysRead = (r: WeekReview) => `${day(r.at - 7 * 86_400_000)} to ${day(r.at)}`;

/** What a review came to, in a sentence. */
export function outcomeText(r: WeekReview): string {
  if (r.end === "failed") return `The review didn't finish: ${r.say.replace(/\.$/, "")}. It tries again in a few hours.`;
  if (r.end === "tooLittle") return "Too little happened in these days to say anything about them.";
  if (r.end === "quiet") return "Nothing worth fixing: every number was about as usual.";
  const n = r.suggestions.length;
  if (!n) return `Nothing worth fixing. ${r.say}`.trim();
  return n === 1 ? "One thing worth fixing" : `${n} things worth fixing`;
}

/** What it read, so you know what it couldn't see. */
export function readText(r: WeekReview): string {
  const n = (k: number, one: string, many = `${one}s`) => (k ? `${k} ${k === 1 ? one : many}` : null);
  const all = [n(r.read.tasks, "task"), n(r.read.events, "event"), n(r.read.moments, "moment you marked", "moments you marked"), n(r.read.messages, "message you wrote", "messages you wrote")];
  return `Read ${all.filter(Boolean).join(", ") || "nothing"}.`;
}

export const agentName = (a: string) => ({ claude: "Claude", codex: "Codex", open_code: "OpenCode" })[a] ?? a;

/** "Finished work waiting to merge, Codex's tasks: 9h 10m now". */
export function targetText(s: WeekSuggestion, w: Pick<Week, "lines" | "names">): string {
  return `${numberName(s, w)}: ${valueText(unitOf(s, w), s.was)} that week`;
}

type Known = Pick<Week, "lines" | "names">;
const known = (s: WeekSuggestion, w: Known) => w.names?.[s.which.id] ?? w.lines.find((l) => l.id === s.which.id);
const unitOf = (s: WeekSuggestion, w: Known): Unit => known(s, w)?.unit ?? "perDay";
const numberName = (s: WeekSuggestion, w: Known) => `${known(s, w)?.what ?? s.which.id}${s.which.agent ? `, ${agentName(s.which.agent)}'s tasks` : ""}`;

const WEEK_MS = 7 * 86_400_000;
/** After as many with too few cases, it can't be told (week/check.rs). */
const WEEKS = 4;
/** When it's looked at after so many weeks: what a Mac that was away noted is
 *  waited for, and a merge has two weeks to be undone in. */
const lookAt = (s: WeekSuggestion, weeks: number) => day((s.shipped ?? 0) + weeks * WEEK_MS + (s.which.id === "undone" ? 14 : 2) * 86_400_000);

/** What became of an answered suggestion, in a line. */
export function fateText(s: WeekSuggestion, w: Known & Partial<Pick<Week, "settings">>): string {
  if (s.chose === "rejected") return "Not this one";
  if (s.change?.reverted) return `Undone on ${day(s.change.reverted)}`;
  if (!s.shipped) return "Picked";
  const c = s.check;
  const since = `In since ${day(s.shipped)}`;
  const off = w.settings?.on === false ? `${since}. It's checked once the weekly review is on again` : null;
  if (!c) return off ?? `${since}. Checked on ${lookAt(s, 1)}`;
  if (c.moved === "tooFew") return c.weeks >= WEEKS ? `${since}. Too little happened in ${WEEKS} weeks to tell if it helped` : (off ?? `${since}. Too little so far to tell; it looks again on ${lookAt(s, c.weeks + 1)}`);
  return checkText(s, c, w);
}

function checkText(s: WeekSuggestion, c: WeekCheck, w: Known): string {
  const [was, is] = [valueText(unitOf(s, w), c.was), valueText(unitOf(s, w), c.is)];
  const over = c.weeks > 1 ? `${c.weeks} weeks` : "the week";
  const verdict = c.moved === "better" ? "It helped" : c.moved === "worse" ? "It didn't help, and it got worse" : "It didn't clearly help";
  return `${verdict}: ${was} ${over} before, ${is} ${over} after`;
}

/** What came of the tries before this one, the latest first. */
export const triesText = (s: WeekSuggestion, w: Known) => [...(s.tries ?? [])].reverse().map((c) => (c.moved === "tooFew" ? "An earlier try: too little happened to tell" : `An earlier try: ${checkText(s, c, w)}`));

/** Checked, and it didn't do what it was for. */
export const failed = (s: WeekSuggestion) => !s.change?.reverted && (s.check?.moved === "worse" || s.check?.moved === "same");

/** The fixes picked in earlier weeks that aren't over: not in yet, being
 *  checked, or checked in the last two weeks. */
export function fixesUnderWay(w: Week): WeekSuggestion[] {
  const over = (s: WeekSuggestion) => s.change?.reverted || (s.check && (s.check.moved !== "tooFew" || s.check.weeks >= WEEKS) ? s.check.at : null);
  const open = (s: WeekSuggestion) => s.chose === "picked" && w.at - (over(s) || w.at) < 2 * WEEK_MS;
  return w.reviews.slice(1).flatMap((r) => r.suggestions.filter(open));
}

/** What a week's suggestions came to, for its line in the history. */
export function tallyText(r: WeekReview): string {
  const n = (f: (s: WeekSuggestion) => boolean, what: string) => {
    const k = r.suggestions.filter(f).length;
    return k ? `${k} ${what}` : null;
  };
  const all = [n((s) => s.check?.moved === "better", "helped"), n(failed, "didn't help"), n((s) => s.chose === "rejected", "turned down")];
  return all.filter(Boolean).join(", ");
}

/** The latest review, when it has something you haven't seen. */
export function unseen(w: Week | null): WeekReview | null {
  const r = w?.settings.on ? w.reviews[0] : undefined;
  return r && !r.seen && r.suggestions.some((s) => !s.chose) ? r : null;
}

export const fileName = (path: string) => path.split("/").slice(-2).join("/");
export const projectName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;

/** What Home tells of: a new review, else a fix that was checked. */
export function weekNews(w: Week | null): { title: string; line: string } | null {
  const r = unseen(w);
  if (r) return { title: `Your week: ${outcomeText(r).toLowerCase()}`, line: r.suggestions[0].title };
  const all = w?.settings.on ? w.reviews.flatMap((r) => r.suggestions) : [];
  const s = all.find((s) => s.check && !s.check.seen && s.check.moved !== "tooFew" && !s.change?.reverted);
  return s ? { title: failed(s) ? "A fix you picked didn't help" : "A fix you picked helped", line: s.title } : null;
}

/** The task a picked suggestion fills New task with. What you wrote isn't
 *  quoted in it, and it warns when the suggestion may draw on it: a repo can
 *  be public. */
export function weekTask(s: WeekSuggestion, w: Known): string {
  const facts = s.evidence.filter((e) => e.kind !== "message" && e.kind !== "moment").map((e) => `- ${e.text}`);
  const own = s.own || facts.length < s.evidence.length ? OWN : "";
  const c = s.change;
  const change = c ? `\n\nThe change to ${fileName(c.file)}, already approved:\n\n${c.old ? `Replace:\n\n${quote(c.old)}\n\nwith:\n\n${quote(c.new)}` : `Add at its end:\n\n${quote(c.new)}`}` : "";
  return `${s.title}

${s.why}

The number it should move: ${targetText(s, w)}.${facts.length ? `\n\nWhat was counted:\n${facts.join("\n")}` : ""}${change}

This comes from Observatory's weekly review. Check that the cause is right before fixing it, and say so if it isn't.${own}

${mark(s)}`;
}

const OWN = "\n\nThis draws on what the user wrote in private: don't copy its words into a commit, a pull request or an issue.";

/** How its merge is known as this fix (week/check.rs). */
const mark = (s: WeekSuggestion) => `Put this line, as it is, in the pull request's description, so Observatory can check whether it helped:\n\nWeekly review: ${s.id}`;

/** The task that looks again at a fix that didn't help. */
export function againTask(s: WeekSuggestion, w: Known): string {
  const change = s.change?.applied ? `\n\nIt was a change to ${fileName(s.change.file)}, which is still in it.` : "";
  return `A fix didn't help: ${s.title}

${s.why}

It should have moved this: ${numberName(s, w)}. ${fateText(s, w)}. In since ${day(s.shipped ?? 0)}.${change}

Find out why, then say which is better, undoing it or another way to fix it, and wait for my answer.${s.own ? OWN : ""}

Only if it's fixed another way, not undone:

${mark(s)}`;
}

const quote = (t: string) =>
  t
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
