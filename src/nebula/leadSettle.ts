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
  /** When it was first due: a wake that can't be tried is given up on
   *  GIVE_UP_MS after, and the lines go with whatever wakes it next. */
  due: number;
}

const KEY = "observatory.leadSettle";
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function load(): Record<string, Waiting> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const out: Record<string, Waiting> = {};
    for (const [id, w] of Object.entries(raw && typeof raw === "object" ? (raw as Record<string, Partial<Waiting> | null>) : {}))
      if (w && typeof w.at === "number" && Array.isArray(w.lines)) out[id] = { at: w.at, lines: w.lines.filter((l) => typeof l === "string"), due: typeof w.due === "number" ? w.due : w.at };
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

/** Wake `leadId` for `lines`: "later" while that can't be tried (the app is
 *  still loading, or doesn't have the lead just now). */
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
            const again = how === "later" && Date.now() < due.due + GIVE_UP_MS;
            if (again) left[leadId] = { ...due, at: Date.now() + RETRY_MS };
            else delete left[leadId];
            save(left);
            if (again) arm(leadId, wake, Date.now());
          },
          () => {},
        );
      },
      // At least a second, so a test's clock runs it.
      Math.max(1_000, w.at - now),
    ),
  );
}
const RETRY_MS = 5_000;
const GIVE_UP_MS = 10 * 60_000;

/** Good news for a lead, held: it's woken for it SETTLE_MS after the first,
 *  whatever joins meanwhile. */
export function settleLater(leadId: string, lines: readonly string[], wake: Wake, now = Date.now()) {
  const all = load();
  const was = all[leadId];
  const at = was?.at ?? now + SETTLE_MS;
  all[leadId] = { at, due: was?.due ?? at, lines: [...(was?.lines ?? []), ...lines].slice(-KEEP) };
  save(all);
  arm(leadId, wake, now);
}
const KEEP = 40;

/** Waits from before a restart, taken up again. */
export function resumeSettles(wake: Wake, now = Date.now()) {
  for (const leadId of Object.keys(load())) arm(leadId, wake, now);
}

/** Forget every wait (tests). */
export function dropSettles() {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
}
