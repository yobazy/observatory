// Good news lets the dust settle before it wakes a lead. A piece of work
// that goes well ends in a burst: its turn ends, it says it's safe to close,
// its checks pass, its PR merges, and its reviewer does the same a minute
// later. Each used to wake the lead that was minding it, for a turn that
// mostly said "Noted". Here the first of them starts a short wait, the rest
// join it, and the lead wakes once to all of it (digested, leadDigest.ts).
// Anything that broke still wakes it at once, and takes what was waiting
// along.
//
// The wait is a time in the lead's record (leadRecord.ts `wake`), beside the
// lines it's for, not in this copy of the app: whichever copy holds the lead
// when it's over wakes it, after a restart too, and a lead that was
// restarted meanwhile is handed the wait with the lines. Lines that go
// sooner, with a failure or under a message of yours, take the wait with
// them. Kept free of the app so its tests run under plain Node.
import type { LeadEventKind } from "./lead.ts";
import { wakeDue, type LeadRecord } from "./leadRecord.ts";

/** How long the first piece of good news waits for the rest. */
export const SETTLE_MS = 2 * 60_000;
/** How long before a wake that failed as it was sent is tried again. */
export const RETRY_MS = 60_000;
/** How often a wake that's due and couldn't go yet is looked at again (the
 *  app still loading, the lead's machine out of reach, another copy having it). */
export const LOOK_MS = 20_000;

/** Whether an event that wakes a lead can wait for the rest of its burst:
 *  what went well. What broke can't. */
export const settles = (kind: LeadEventKind) => kind === "finished" || kind === "safe to close" || kind === "CI passed" || kind === "PR merged";

const looks = new Map<string, { wake: number; timer: ReturnType<typeof setTimeout> }>();

/** A lead's record as just seen, at `now` by its machine's clock: while good
 *  news waits in it, `look` is called once the wait is over. A wait already
 *  watched is left alone, so reading the record often never puts it off. */
export function watchWake(leadId: string, r: Pick<LeadRecord, "held" | "wake">, now: number, look: (leadId: string) => void) {
  const was = looks.get(leadId);
  const wake = r.held.length ? r.wake : undefined;
  if (was && was.wake === wake) return;
  if (was) clearTimeout(was.timer);
  looks.delete(leadId);
  if (wake === undefined) return;
  // Never at once: one that's overdue at launch lets the app load first.
  lookIn(leadId, wake, Math.max(1_000, wake - now), look);
}

function lookIn(leadId: string, wake: number, ms: number, look: (leadId: string) => void) {
  const timer = setTimeout(() => {
    if (looks.get(leadId)?.timer === timer) looks.delete(leadId);
    look(leadId);
  }, ms);
  looks.set(leadId, { wake, timer });
}

/** A look that couldn't wake the lead, though its record as last seen (`r`)
 *  still has the wait: another in LOOK_MS, unless one is set already. */
export function lookAgain(leadId: string, r: Pick<LeadRecord, "held" | "wake"> | undefined, now: number, look: (leadId: string) => void) {
  if (looks.has(leadId) || !r || r.wake === undefined || !r.held.length) return;
  lookIn(leadId, r.wake, wakeDue(r, now) ? LOOK_MS : Math.max(1_000, r.wake - now), look);
}
