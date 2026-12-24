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
  | { do: "apply"; id: string };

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
  return l.moved === "same" ? `about as before (${valueText(l.unit, l.before)})` : `${l.moved}, ${was}`;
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
export function targetText(s: WeekSuggestion, w: Known): string {
  return `${numberName(s, w)}: ${valueText(unitOf(s, w), s.was)} that week`;
}

type Known = Pick<Week, "lines" | "names">;
const known = (s: WeekSuggestion, w: Known) => w.names?.[s.which.id] ?? w.lines.find((l) => l.id === s.which.id);
const unitOf = (s: WeekSuggestion, w: Known): Unit => known(s, w)?.unit ?? "perDay";
const numberName = (s: WeekSuggestion, w: Known) => `${known(s, w)?.what ?? s.which.id}${s.which.agent ? `, ${agentName(s.which.agent)}'s tasks` : ""}`;

/** The latest review, when it has something you haven't seen. */
export function unseen(w: Week | null): WeekReview | null {
  const r = w?.settings.on ? w.reviews[0] : undefined;
  return r && !r.seen && r.suggestions.some((s) => !s.chose) ? r : null;
}

export const fileName = (path: string) => path.split("/").slice(-2).join("/");
export const projectName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;

/** The task a picked suggestion fills New task with. What you wrote isn't
 *  quoted in it, and it warns when the suggestion may draw on it: a repo can
 *  be public. */
export function weekTask(s: WeekSuggestion, w: Known): string {
  const facts = s.evidence.filter((e) => e.kind !== "message" && e.kind !== "moment").map((e) => `- ${e.text}`);
  const own = s.own || facts.length < s.evidence.length ? "\n\nThis draws on what the user wrote in private: don't copy its words into a commit, a pull request or an issue." : "";
  const c = s.change;
  const change = c ? `\n\nThe change to ${fileName(c.file)}, already approved:\n\n${c.old ? `Replace:\n\n${quote(c.old)}\n\nwith:\n\n${quote(c.new)}` : `Add at its end:\n\n${quote(c.new)}`}` : "";
  return `${s.title}

${s.why}

The number it should move: ${targetText(s, w)}.${facts.length ? `\n\nWhat was counted:\n${facts.join("\n")}` : ""}${change}

This comes from Observatory's weekly review. Check that the cause is right before fixing it, and say so if it isn't.${own}`;
}

const quote = (t: string) =>
  t
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
