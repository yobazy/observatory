// Good news lets the dust settle before it wakes a lead. A piece of work
// that goes well ends in a burst: its turn ends, it says it's safe to close,
// its checks pass, its PR merges, and its reviewer does the same a minute
// later. Each used to wake the lead that was minding it, for a turn that
// mostly said "Noted". Here the first of them starts a short wait, the rest
// join it, and the lead wakes once to all of it (digested, leadDigest.ts).
// Anything that broke still wakes it at once, and takes what was waiting
// along. The wait is kept over a restart; if this copy of the app is gone
// for good, the lines are still held for the lead's next wake, so they're
// late, never lost.
import type { LeadEventKind } from "./lead.ts";

/** How long the first piece of good news waits for the rest. */
export const SETTLE_MS = 2 * 60_000;

/** Whether an event that wakes a lead can wait for the rest of its burst:
 *  what went well. What broke can't. */
export const settles = (kind: LeadEventKind) => kind === "finished" || kind === "safe to close" || kind === "CI passed" || kind === "PR merged";

interface Waiting {
  /** When the lead is woken (ms). */
  at: number;
  /** The lines it's woken for: if none is still held then, it has them. */
  lines: string[];
  /** How often a wake was tried and couldn't go: after MOST_TRIES it's
   *  given up on, and the lines go with whatever wakes the lead next. Tries,
   *  not time, so a Mac asleep for an hour hasn't used them up. */
  tries?: number;
}

const KEY = "observatory.leadSettle";
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function load(): Record<string, Waiting> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const out: Record<string, Waiting> = {};
    for (const [id, w] of Object.entries(raw && typeof raw === "object" ? (raw as Record<string, Partial<Waiting> | null>) : {}))
      if (w && typeof w.at === "number" && Array.isArray(w.lines)) out[id] = { at: w.at, lines: w.lines.filter((l) => typeof l === "string"), ...(typeof w.tries === "number" ? { tries: w.tries } : {}) };
    return out;
  } catch {
    return {};
  }
}
function save(all: Record<string, Waiting>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Without storage the wait lasts until the app quits; the lines are held either way.
  }
}

/** Wake `leadId` for `lines`: true once it's woken, false when there's
 *  nothing left to wake it for, and "later" while it couldn't go (the app is
 *  still loading or doesn't have the lead just now, its record is out of
 *  reach, the send failed). */
export type Wake = (leadId: string, lines: string[]) => Promise<boolean | "later">;

function arm(leadId: string, wake: Wake, now: number) {
  if (timers.has(leadId)) return;
  const w = load()[leadId];
  if (!w) return;
  timers.set(
    leadId,
    setTimeout(
      () => {
        timers.delete(leadId);
        const all = load();
        const due = all[leadId];
        if (!due) return;
        void wake(leadId, due.lines).then(
          (how) => {
            const left = load();
            const tries = (due.tries ?? 0) + 1;
            const again = how === "later" && tries < MOST_TRIES;
            if (again) left[leadId] = { ...(left[leadId] ?? due), at: Date.now() + RETRY_MS, tries };
            else delete left[leadId];
            save(left);
            if (again) arm(leadId, wake, Date.now());
          },
          // wake() answers; it doesn't throw.
          () => {},
        );
      },
      // Never at once: one that's overdue at launch lets the app load first.
      Math.max(1_000, w.at - now),
    ),
  );
}
const RETRY_MS = 20_000;
const MOST_TRIES = 30;

/** Good news for a lead, held: it's woken for it SETTLE_MS after the first,
 *  whatever joins meanwhile. */
export function settleLater(leadId: string, lines: readonly string[], wake: Wake, now = Date.now()) {
  const all = load();
  const was = all[leadId];
  all[leadId] = { ...was, at: was?.at ?? now + SETTLE_MS, lines: [...(was?.lines ?? []), ...lines].slice(-KEEP) };
  save(all);
  arm(leadId, wake, now);
}
const KEEP = 40;

/** Waits from before a restart, taken up again: by the window that runs
 *  the leads, not by each that's open. */
export function resumeSettles(wake: Wake, now = Date.now()) {
  for (const leadId of Object.keys(load())) arm(leadId, wake, now);
}
