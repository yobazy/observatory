// RICE for the Matrix (S86): Reach × Impact × Confidence ÷ Effort, scored on
// short scales and multiplied up as a deadline nears. Reach is who it helps,
// set once per project and inherited by its ideas; Effort is your time
// (brief, answers, review, trying it), not the agent's. The scales, the
// score and its breakdown, the value-against-effort quadrants and the
// ranking live here, free of the app, so their tests run under plain Node.
import { daysUntil, due, isOpen, SOON_DAYS, type Idea } from "./ideaList.ts";

export type Field = "reach" | "impact" | "confidence" | "effort";

/** What's stored on an idea. `suggested`: the agent CLI's guess, shown
 *  dashed until accepted or a field is changed by hand. */
export interface Rice {
  reach?: number;
  impact?: number;
  confidence?: number;
  effort?: number;
  /** Once it's in motion (S112): your time still to give it, beside Effort,
   *  which stays the estimate for starting it. */
  left?: number;
  suggested?: true;
}

export interface Step {
  value: number;
  /** As a chip shows it. */
  chip: string;
  /** The digit that picks it once its field's letter is pressed: the chip's
   *  own number where it has one. */
  key: string;
  /** What it means, on hover and in the prompt. */
  words: string;
}

export const SCALES: Record<Field, Step[]> = {
  reach: [
    { value: 1, chip: "1", key: "1", words: "just me" },
    { value: 2, chip: "2", key: "2", words: "a few people" },
    { value: 5, chip: "5", key: "5", words: "a client or my users" },
    { value: 10, chip: "10", key: "0", words: "many users or income" },
  ],
  impact: [
    { value: 0.25, chip: "¼", key: "4", words: "minimal" },
    { value: 0.5, chip: "½", key: "5", words: "low" },
    { value: 1, chip: "1", key: "1", words: "medium" },
    { value: 2, chip: "2", key: "2", words: "high" },
    { value: 3, chip: "3", key: "3", words: "massive" },
  ],
  confidence: [
    { value: 0.5, chip: "50%", key: "5", words: "a hunch" },
    { value: 0.8, chip: "80%", key: "8", words: "fairly sure" },
    { value: 1, chip: "100%", key: "1", words: "sure" },
  ],
  effort: [
    { value: 0.25, chip: "15m", key: "1", words: "15 minutes" },
    { value: 0.5, chip: "30m", key: "2", words: "30 minutes" },
    { value: 1, chip: "1–2h", key: "3", words: "an hour or two" },
    { value: 2, chip: "½d", key: "4", words: "half a day" },
    { value: 4, chip: "1d+", key: "5", words: "a day or more" },
  ],
};

export const FIELDS: Field[] = ["reach", "impact", "confidence", "effort"];
export const FIELD_LABEL: Record<Field, string> = { reach: "Reach", impact: "Impact", confidence: "Confidence", effort: "Effort" };
/** What each field measures, on hover: a step's words alone ("a hunch")
 *  don't say of what. */
export const FIELD_ASKS: Record<Field, string> = {
  reach: "Who it helps",
  impact: "How much it helps them",
  confidence: "How sure you are it pays off as hoped",
  effort: "Your own time on it, not the agent's",
};

/** Reach when neither the idea nor its project has one. */
export const DEFAULT_REACH = 1;

/** The scale's step nearest `v`; the lower one on a tie. */
export function snap(field: Field, v: number): number {
  let best = SCALES[field][0].value;
  for (const s of SCALES[field]) if (Math.abs(s.value - v) < Math.abs(best - v) - 1e-9) best = s.value;
  return best;
}

/** The step a digit picks in a field, by its chip's own number: 5 is Reach 5. */
export const stepByKey = (field: Field, key: string): Step | undefined => SCALES[field].find((s) => s.key === key);

/** Where the matrix's effort line is drawn: past the last step still at or
 *  below the split, midway to the next, so no dot sits on it. */
export function effortLine(effort: number): number {
  const steps = SCALES.effort.map((s) => s.value);
  const last = steps.filter((v) => v <= effort).pop() ?? steps[0];
  return last * Math.SQRT2;
}

/** A step's chip and words, for a stored value. */
export function stepOf(field: Field, v: number | undefined): Step | undefined {
  return v === undefined ? undefined : SCALES[field].find((s) => s.value === v);
}

/** An idea's (or a thread's, S112) Reach: its own, else its project's (by
 *  repo path), else 1. `inherited` while it isn't set on the idea. */
export function reachOf(idea: Pick<Idea, "project" | "rice">, projectReach: Record<string, number> | undefined): { value: number; inherited: boolean } {
  const own = idea.rice?.reach;
  if (own !== undefined) return { value: own, inherited: false };
  const p = idea.project === null ? undefined : projectReach?.[idea.project];
  return { value: p ?? DEFAULT_REACH, inherited: true };
}

/** Scored once Impact, Confidence and Effort are set; Reach can be inherited. */
export function isScored(idea: Pick<Idea, "rice">): boolean {
  const r = idea.rice;
  return !!r && r.impact !== undefined && r.confidence !== undefined && r.effort !== undefined;
}

export type TimeFactor = { factor: 1 | 1.5 | 2; why: "overdue" | "due soon" | null };

/** ×2 when overdue, ×1.5 when due within SOON_DAYS, else ×1. */
export function timeFactor(idea: Idea, today: string): TimeFactor {
  const d = due(idea, today);
  return d === "overdue" ? { factor: 2, why: "overdue" } : d === "soon" ? { factor: 1.5, why: "due soon" } : { factor: 1, why: null };
}

/** The same push from a deadline alone, for work already under way (S112). */
export function deadlineFactor(deadline: string | null | undefined, today: string): TimeFactor {
  if (!deadline) return { factor: 1, why: null };
  const d = daysUntil(deadline, today);
  return d < 0 ? { factor: 2, why: "overdue" } : d <= SOON_DAYS ? { factor: 1.5, why: "due soon" } : { factor: 1, why: null };
}

export interface Score {
  reach: number;
  reachInherited: boolean;
  impact: number;
  confidence: number;
  effort: number;
  /** R × I × C. */
  value: number;
  time: TimeFactor;
  /** value ÷ E × time. */
  score: number;
  suggested: boolean;
  /** Work already in motion (S112): Effort is what's left of your time on
   *  it (answering, reviewing, trying it), so the score is value for that. */
  remaining?: true;
}

/** An idea's score, or null until it's scored. */
export function scoreOf(idea: Idea, projectReach: Record<string, number> | undefined, today: string): Score | null {
  return scoreFrom(idea, projectReach, timeFactor(idea, today));
}

/** A score from what's stored (an idea's, or a thread's own, S112), with
 *  the deadline's push given; null until Impact, Confidence and Effort are set. */
export function scoreFrom(of: Pick<Idea, "project" | "rice">, projectReach: Record<string, number> | undefined, time: TimeFactor): Score | null {
  if (!isScored(of)) return null;
  const r = of.rice!;
  const reach = reachOf(of, projectReach);
  const value = reach.value * r.impact! * r.confidence!;
  return {
    reach: reach.value,
    reachInherited: reach.inherited,
    impact: r.impact!,
    confidence: r.confidence!,
    effort: r.effort!,
    value,
    time,
    score: (value / r.effort!) * time.factor,
    suggested: !!r.suggested,
  };
}

/** One decimal, without a trailing ".0": 24, 1.3, 0.1. */
export function round1(n: number): string {
  return String(Math.round(n * 10) / 10);
}

/** "5 × 2 × 80% ÷ 0.5 × 1.5 due soon = 24"; "÷ 0.5 left" for work in motion. */
export function breakdown(s: Score): string {
  const time = s.time.why ? ` × ${s.time.factor} ${s.time.why}` : "";
  const left = s.remaining ? " left" : "";
  return `${s.reach} × ${s.impact} × ${Math.round(s.confidence * 100)}% ÷ ${s.effort}${left}${time} = ${round1(s.score)}`;
}

export type Quadrant = "quick" | "bet" | "fill" | "sink";

export const QUADRANT_LABEL: Record<Quadrant, string> = {
  quick: "Quick win",
  bet: "Big bet",
  fill: "Fill-in",
  sink: "Time sink",
};

export const QUADRANT_HINT: Record<Quadrant, string> = {
  quick: "High value for little of your time: do these first",
  bet: "High value, but a lot of your time: plan for them",
  fill: "Little value, little time: for a spare half hour",
  sink: "Little value for a lot of your time: drop them, or rethink them",
};

/** Under this many scored ideas the split is fixed rather than the median: at
 *  high impact you're sure of on something just for you, since Reach is 1 until
 *  you set it, for an hour or two. */
export const MEDIAN_FROM = 6;
export const FIXED_SPLIT = { value: 2, effort: 1 };

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Where the matrix splits: the median value and effort of what's scored,
 *  or FIXED_SPLIT with fewer than six scored. */
export function split(scores: Pick<Score, "value" | "effort">[]): { value: number; effort: number; median: boolean } {
  if (scores.length < MEDIAN_FROM) return { ...FIXED_SPLIT, median: false };
  return { value: median(scores.map((s) => s.value)), effort: median(scores.map((s) => s.effort)), median: true };
}

/** High value is at or above the split, low effort at or below it. */
export function quadrant(s: Pick<Score, "value" | "effort">, at: { value: number; effort: number }): Quadrant {
  const high = s.value >= at.value;
  const low = s.effort <= at.effort;
  return high ? (low ? "quick" : "bet") : low ? "fill" : "sink";
}

export interface Ranked {
  idea: Idea;
  score: Score;
}

/** The open scored ideas, best first: by score, then the nearest deadline
 *  (none last), then the newest. */
export function rank(ideas: Idea[], projectReach: Record<string, number> | undefined, today: string): Ranked[] {
  const out: Ranked[] = [];
  for (const idea of ideas) {
    if (!isOpen(idea)) continue;
    const score = scoreOf(idea, projectReach, today);
    if (score) out.push({ idea, score });
  }
  const dl = (i: Idea) => i.deadline ?? "9999-99-99";
  return out.sort((a, b) => b.score.score - a.score.score || dl(a.idea).localeCompare(dl(b.idea)) || b.idea.createdAt - a.idea.createdAt);
}

/** Ideas by score for the Ideas view's Score sort: the scored ranked, then
 *  the rest in the order they came. */
export function byScore(ideas: Idea[], projectReach: Record<string, number> | undefined, today: string): Idea[] {
  const ranked = rank(ideas, projectReach, today).map((r) => r.idea);
  const set = new Set(ranked);
  return [...ranked, ...ideas.filter((i) => !set.has(i))];
}

/** A project's backlog value: the sum of its three best scores. */
export function backlogValue(scores: number[]): number {
  return [...scores]
    .sort((a, b) => b - a)
    .slice(0, 3)
    .reduce((n, s) => n + s, 0);
}

/** `rice` with one field set by hand: the rest kept, and no longer a
 *  suggestion. Undefined clears the field. */
export function withField(rice: Rice | undefined, field: Field, value: number | undefined): Rice {
  const next: Rice = { ...rice, [field]: value };
  delete next.suggested;
  if (value === undefined) delete next[field];
  return next;
}

/** A suggestion accepted: the same scores, yours now. */
export function accepted(rice: Rice | undefined): Rice | undefined {
  if (!rice?.suggested) return rice;
  const next = { ...rice };
  delete next.suggested;
  return next;
}
