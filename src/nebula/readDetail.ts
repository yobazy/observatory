// How much of the work the Read view shows (S137): Normal (replies, the work
// folded), Thinking (what it thought, open too) or Verbose (every run of
// steps open with its output). Set in Settings › Reading & previews, and for
// one thread from its band's ⋯. Kept free of the app so its tests run under
// plain Node.

import { earlierSteps, type EarlierSteps } from "./stepFold.ts";
import { workShows, type TurnWork } from "./readerTurns.ts";
import type { Entry } from "./transcript.ts";

export type ReadDetail = "normal" | "thinking" | "verbose";

export const READ_DETAILS: { id: ReadDetail; label: string; note: string }[] = [
  { id: "normal", label: "Normal", note: "Replies, with the work folded" },
  { id: "thinking", label: "Thinking", note: "What it thought, open too" },
  { id: "verbose", label: "Verbose", note: "Every step open, with its output" },
];

/** What starts open at a level. Each is where a row starts: a click still
 *  opens or folds it. */
export interface ReadOpens {
  /** The turn under way's earlier runs fold behind "› N earlier steps". */
  earlierFold: boolean;
  /** A finished turn's work shows without opening "Worked for". */
  work: boolean;
  /** "Thought for 12s" folds start open. */
  thought: boolean;
  /** Runs of steps start open, each call listed. */
  steps: boolean;
  /** Each call's output starts open. */
  output: boolean;
}

// The same object for a level every time, so rows given it aren't drawn again.
const OPENS: Record<ReadDetail, ReadOpens> = {
  normal: { earlierFold: true, work: false, thought: false, steps: false, output: false },
  thinking: { earlierFold: true, work: false, thought: true, steps: false, output: false },
  verbose: { earlierFold: false, work: true, thought: true, steps: true, output: true },
};

export const readOpens = (level: ReadDetail): ReadOpens => OPENS[level];

/** A saved level read back: anything else (a later build's, a typo) is Normal. */
const levelOf = (v: unknown): ReadDetail | null => (v === "normal" || v === "thinking" || v === "verbose" ? v : null);

/** Where the levels are kept: Settings' one, and each thread's own, by agent id. */
export interface DetailPrefs {
  readDetail?: ReadDetail;
  threadReadDetail?: Record<string, ReadDetail>;
}

/** The level Settings sets, Normal when unset. */
export const defaultDetail = (prefs: DetailPrefs): ReadDetail => levelOf(prefs.readDetail) ?? "normal";

/** The level a thread reads at: its own, when its ⋯ set one, else Settings'. */
export function readDetailOf(prefs: DetailPrefs, agentId: string): ReadDetail {
  return levelOf(prefs.threadReadDetail?.[agentId]) ?? defaultDetail(prefs);
}

/** `prefs` with a thread's own level. Picking Settings' level drops the
 *  thread's, so it follows Settings again; the last one gone drops the map. */
export function withThreadDetail<P extends DetailPrefs>(prefs: P, agentId: string, level: ReadDetail): P {
  const own = { ...prefs.threadReadDetail };
  if (level === defaultDetail(prefs)) delete own[agentId];
  else own[agentId] = level;
  return { ...prefs, threadReadDetail: Object.keys(own).length ? own : undefined };
}

/** The turn under way's "› N earlier steps" fold (stepFold.ts) at a level:
 *  none in Verbose, which shows everything. */
export function stepFoldAt(entries: Entry[], live: boolean, opens: ReadOpens): EarlierSteps | null {
  return opens.earlierFold ? earlierSteps(entries, live) : null;
}

/** Whether a turn's work shows before you click its "Worked for": always in
 *  Verbose, else as readerTurns.ts decides. */
export function workShown(w: TurnWork, unread: number | null, opens: ReadOpens): boolean {
  return opens.work || workShows(w, unread);
}
