// A thread's check before "done" as every copy of the app shares it: one
// small record per thread, on the machine the thread runs on
// (review_record.rs), read and written there by the installed app, Observatory
// Dev and Live, an app on another machine, and that machine's server by
// itself (src/headless/leads.ts). Two rules make a finished turn checked once:
// - A copy claims the thread, in the record, before it runs a check or the
//   reviewer, and says every few seconds that it's still at it. While it
//   does, no other copy starts. One that's gone quiet for LEASE_MS has
//   stopped, and another may take the thread.
// - What's settled says when its claim was taken, by the clock of the thread's
//   machine, which also times the thread's turns: a turn that ended before
//   then was covered by it, and is nobody's to check again.
// The record also carries what the last check found, so every copy shows it.
// Kept free of the app so its tests run under plain Node.
import type { ReviewRecord } from "./review.ts";

export interface SharedReview {
  /** What the last check found (review.ts). */
  rec?: ReviewRecord;
  /** When the claim behind the last settled check was taken (ms). */
  settled?: number;
  /** The copy checking the thread now: since when, and when it last said so. */
  doing?: { copy: string; since: number; at: number };
  /** `rec` is a fail whose follow-up hasn't gone to the thread yet: a copy
   *  that takes the thread over sends it, and doesn't count the fail again. */
  unsent?: true;
}

/** A copy that hasn't said it's still checking for this long has stopped
 *  (review_record.rs has the same). */
export const LEASE_MS = 60_000;
/** How often the copy that's checking says so. */
export const BEAT_MS = 15_000;

/** A timestamp in ms, whether it came in seconds or ms. */
export const turnMs = (t: number) => (t < 1e12 ? t * 1000 : t);

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** What a record's file holds, or an empty one. `rec` is taken as it is:
 *  review.ts cleans it as it's kept. */
export function parseShared(raw: unknown): SharedReview {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = r.doing as Partial<NonNullable<SharedReview["doing"]>> | undefined;
  return {
    ...(r.rec && typeof r.rec === "object" ? { rec: r.rec as ReviewRecord } : {}),
    ...(num(r.settled) ? { settled: r.settled } : {}),
    ...(d && typeof d.copy === "string" && num(d.since) && num(d.at) ? { doing: { copy: d.copy, since: d.since, at: d.at } } : {}),
    ...(r.unsent === true ? { unsent: true as const } : {}),
  };
}

/** Whether a copy is checking the thread now. A clock put back counts as long ago. */
export const claimLive = (r: SharedReview, now: number): boolean => !!r.doing && Math.abs(now - r.doing.at) < LEASE_MS;

/** Whether the turn that ended at `turn` was already looked at. */
export const turnSettled = (r: SharedReview, turn: number): boolean => r.settled !== undefined && turn <= r.settled;

/** The record with `copy` checking the thread for the turn that ended at
 *  `turn`; null when that turn is settled, or another copy is at it. */
export function claimTurn(r: SharedReview, copy: string, turn: number, now: number): SharedReview | null {
  if (turnSettled(r, turn)) return null;
  if (r.doing && r.doing.copy !== copy && claimLive(r, now)) return null;
  return { ...r, doing: { copy, since: now, at: now } };
}

/** `copy` is still at it; null when the thread isn't its any more. */
export function keepClaim(r: SharedReview, copy: string, now: number): SharedReview | null {
  return r.doing?.copy === copy ? { ...r, doing: { ...r.doing, at: now } } : null;
}

/** `copy` is done, with what it found if anything; null when the thread
 *  isn't its any more, and what it found doesn't count. */
export function settleClaim(r: SharedReview, copy: string, rec?: ReviewRecord): SharedReview | null {
  if (r.doing?.copy !== copy) return null;
  return { ...(rec ? { rec } : r.rec ? { rec: r.rec } : {}), settled: Math.max(r.settled ?? 0, r.doing.since) };
}

/** How long after a turn's end a look at it is taken (reviewRunner.ts SETTLE). */
const LOOK_MS = 10_000;

/** A turn an app looked at and found nothing to check in (it ended on a
 *  question, say, which only an app's triage tells): settled, so no other
 *  copy checks it. Null when it's settled already or a copy is at it. */
export function passTurn(r: SharedReview, turn: number, now: number): SharedReview | null {
  if (turnSettled(r, turn) || claimLive(r, now)) return null;
  const { doing: _gone, ...rest } = r;
  return { ...rest, settled: Math.min(now, turn + LOOK_MS) };
}
