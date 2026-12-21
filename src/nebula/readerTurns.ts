// The Read view's turns as Orca's native chat reads them: each message's
// time, and a finished turn's work folded behind "Worked for 2m 10s" unless
// it changed files or opened a PR. Kept free of the app so its tests run
// under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/transcript/turns/native-chat-quiet-turns.ts,
// src/shared/native-chat/transcript/messages/native-chat-message-time.ts

import { EDITS, clock, type Entry, type TStep } from "./transcript.ts";

/** A step that changed a file: its turn keeps its work on screen. */
export const changedFile = (s: TStep) => EDITS.has(s.tool) && s.ok !== false;
/** A step that opened a pull request: one that printed its URL, or a
 *  `gh pr create` that worked when the URL wasn't read. */
export const openedPr = (s: TStep) => !!s.pr || (s.tool === "Bash" && s.ok !== false && /\bgh\s+pr\s+create\b/.test(s.target));

export interface TurnWork {
  /** The prompt the turn starts at. */
  prompt: number;
  /** The entries between the prompt and the turn's last reply: its steps,
   *  and what it said along the way. */
  work: number[];
  /** The turn's last reply. */
  reply: number;
  /** How long it worked, prompt to last reply, in seconds. */
  seconds: number;
  /** Over: a later prompt came, or the thread isn't working on it now. */
  ended: boolean;
  /** You stopped it. */
  stopped: boolean;
  /** Changed files or opened a PR: its work stays open once it ends. */
  keepsWork: boolean;
  /** The PRs it opened, by their URLs, in order, once each. */
  prs: string[];
}

/** Each turn of `entries` with work to fold, by its prompt's entry number.
 *  `lastLive` says the last turn is still under way. */
export function turnWork(entries: Entry[], lastLive: boolean): Map<number, TurnWork> {
  const out = new Map<number, TurnWork>();
  const starts = entries.flatMap((e, i) => (e.kind === "you" ? [i] : []));
  starts.forEach((from, k) => {
    const to = k + 1 < starts.length ? starts[k + 1] : entries.length;
    const turn = entries.slice(from + 1, to);
    const live = k === starts.length - 1 && lastLive;
    // What follows the last reply (a command you ran at the prompt) isn't
    // the turn's work: it stays where it is.
    let last = -1;
    turn.forEach((e, i) => {
      if (e.kind === "claude") last = i;
    });
    const stopped = turn.some((e) => e.kind === "stopped");
    const work = last > 0 ? turn.slice(0, last).filter((e) => e.kind !== "image") : [];
    if (!work.length) return;
    const steps = work.flatMap((e) => e.steps);
    out.set(entries[from].n, {
      prompt: entries[from].n,
      work: work.map((e) => e.n),
      reply: turn[last].n,
      seconds: Math.max(0, turn[last].at - entries[from].at),
      ended: !live,
      stopped,
      keepsWork: steps.some((s) => changedFile(s) || openedPr(s)),
      prs: [...new Set(steps.flatMap((s) => (s.pr ? [s.pr] : [])))],
    });
  });
  return out;
}

/** Whether a turn's work shows: a finished turn's folds away, unless it
 *  changed files, opened a PR or was stopped; work you haven't seen yet
 *  (`unread`, the first new entry) stays out too. */
export function workShows(t: TurnWork, unread: number | null): boolean {
  if (!t.ended || t.keepsWork || t.stopped) return true;
  return unread !== null && t.work.some((n) => n >= unread);
}

/** "Worked for 2m 10s", or "Stopped after 12s". */
export function workedLine(t: Pick<TurnWork, "seconds" | "stopped">): string {
  return `${t.stopped ? "Stopped after" : "Worked for"} ${clock(t.seconds)}`;
}

/** Markdown read as plain words, for a preview a few lines long: no code
 *  blocks, marks, link targets or list bullets, and one space between. */
export function plainPreview(md: string): string {
  return md
    .replace(/(```|~~~)[\s\S]*?(\1|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/(\*\*|__|\*|_|`)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** When a message was sent: the time today, "Yesterday 3:42 PM", else the
 *  date and time, with the year when it isn't this one. `at` and `now` are
 *  Unix seconds and ms. */
export function messageTime(at: number, now = Date.now(), locale?: string): string {
  if (!at) return "";
  const date = new Date(at * 1000);
  const today = new Date(now);
  const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return time;
  const before = new Date(today);
  before.setDate(today.getDate() - 1);
  if (date.toDateString() === before.toDateString()) return `Yesterday ${time}`;
  return date.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** The whole date and time, for a timestamp's tooltip. */
export function fullTime(at: number, locale?: string): string {
  return at ? new Date(at * 1000).toLocaleString(locale, { dateStyle: "full", timeStyle: "short" }) : "";
}
