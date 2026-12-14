// Times in a chat as small centred dividers, the way a messaging app shows
// them: a line such as "Yesterday 10:28 PM" only where time has passed,
// instead of a time on every message (S101). Shared by the desktop's Read
// view, the phone web view and the iPhone app (S105), so it has no imports.
// Times are Unix seconds, as transcripts give them; `now` is ms, as
// Date.now() gives it.

/** How long a pause earns a divider, in seconds. */
export const DIVIDER_GAP = 30 * 60;

/** Days from `a`'s calendar day to `b`'s, in local time. Rounded, so a
 *  day that's 23 or 25 hours long across a clock change still counts as one. */
function daysBetween(a: Date, b: Date): number {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((day(b) - day(a)) / 86_400_000);
}

/** The label for a message sent at `at`: "Today 12:22 AM", "Yesterday
 *  10:28 PM", the weekday within six days ("Saturday 5:54 PM"), else the
 *  date ("Dec 3, 5:54 PM", with the year when it isn't this one). The clock
 *  is the locale's 12- or 24-hour one unless `hour12` says. */
export function dayTime(at: number, now: number, locale?: string, hour12?: boolean): string {
  const date = new Date(at * 1000);
  const today = new Date(now);
  const set = hour12 === undefined ? {} : { hour12 };
  // A 24-hour clock reads 00:22, a 12-hour one 12:22 AM.
  const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric", ...set }).resolvedOptions().hourCycle;
  const hour = cycle === "h23" || cycle === "h24" ? "2-digit" : "numeric";
  const time = date.toLocaleTimeString(locale, { hour, minute: "2-digit", ...set });
  const ago = daysBetween(date, today);
  if (ago === 0) return `Today ${time}`;
  if (ago === 1) return `Yesterday ${time}`;
  if (ago > 1 && ago <= 6) return `${date.toLocaleDateString(locale, { weekday: "long" })} ${time}`;
  const sameYear = date.getFullYear() === today.getFullYear();
  const day = date.toLocaleDateString(locale, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  return `${day}, ${time}`;
}

/** The divider before a message sent at `at`, when the one before it was
 *  sent at `prev`: a label when 30 minutes or more have passed or the day
 *  changed, else null. The first message (`prev` null) gets one too, so a
 *  thread starts by saying when. A message with no time gets none. */
export function dividerLabel(prev: number | null, at: number, now: number = Date.now(), locale?: string, hour12?: boolean): string | null {
  if (!at) return null;
  if (prev) {
    const sameDay = daysBetween(new Date(prev * 1000), new Date(at * 1000)) === 0;
    if (sameDay && at - prev < DIVIDER_GAP) return null;
  }
  return dayTime(at, now, locale, hour12);
}

/** The dividers in a run of messages, by each message's key: each one is
 *  measured from the message before it. Messages with no time are skipped
 *  and don't reset the gap. */
export function dividers<K>(messages: { key: K; at: number }[], now: number = Date.now(), locale?: string, hour12?: boolean): Map<K, string> {
  const out = new Map<K, string>();
  let prev: number | null = null;
  for (const m of messages) {
    if (!m.at) continue;
    const label = dividerLabel(prev, m.at, now, locale, hour12);
    if (label) out.set(m.key, label);
    prev = m.at;
  }
  return out;
}
