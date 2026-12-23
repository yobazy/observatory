// Remind me (S120): a thread you want back later, at a time picked from a
// message's ⋯ menu in the Read view. When it comes due (reminderRunner.ts
// looks each minute), the thread goes to the top of Follow up marked
// "Reminder" and a banner says so. Kept on this device, in localStorage.
// The times and the store are here, free of the app, so their tests run
// under plain Node.
import { onOtherWindow } from "./ownStorage.ts";

/** "minute" is the test hook: dev builds offer it, to see one come due. */
export type RemindChoice = "hour" | "evening" | "morning" | "week" | "minute";

export const REMIND_CHOICES: { choice: RemindChoice; label: string }[] = [
  { choice: "hour", label: "In 1 hour" },
  { choice: "evening", label: "This evening (6 PM)" },
  { choice: "morning", label: "Tomorrow morning (9 AM)" },
  { choice: "week", label: "Next week" },
];

/** `days` after `d`, on the hour `hour`, in this machine's time zone. */
function onHour(d: Date, days: number, hour: number): number {
  const out = new Date(d);
  out.setDate(out.getDate() + days);
  out.setHours(hour, 0, 0, 0);
  return out.getTime();
}

/** When a choice made at `now` comes due (ms). This evening is 6 PM, the
 *  next one once it's past; tomorrow morning is 9 AM the next day, or this
 *  morning in the small hours; next week is the coming Monday at 9 AM. */
export function dueAt(choice: RemindChoice, now: Date): number {
  switch (choice) {
    case "minute":
      return now.getTime() + 60_000;
    case "hour":
      return now.getTime() + 3_600_000;
    case "evening":
      return onHour(now, now.getHours() < 18 ? 0 : 1, 18);
    case "morning":
      return onHour(now, now.getHours() < 5 ? 0 : 1, 9);
    case "week":
      return onHour(now, (8 - now.getDay()) % 7 || 7, 9);
  }
}

export interface Reminder {
  agent: string;
  at: number;
}

/** The reminders due by `now` (ms), the earliest first. */
export function due(list: Reminder[], now: number): Reminder[] {
  return list.filter((r) => r.at <= now).sort((a, b) => a.at - b.at);
}

/** When it's due, the way the thread says it: "Today 6:00 PM", "Tomorrow
 *  9:00 AM", "Mon 9:00 AM" within the week, else "Dec 22, 9:00 AM". */
export function whenLabel(at: number, now: Date, locale?: string): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((onHour(d, 0, 0) - onHour(now, 0, 0)) / 86_400_000);
  const day =
    days === 0
      ? "Today"
      : days === 1
        ? "Tomorrow"
        : days > 1 && days < 7
          ? d.toLocaleDateString(locale, { weekday: "short" })
          : d.toLocaleDateString(locale, { month: "short", day: "numeric" }) + ",";
  // Newer ICU puts a narrow no-break space before AM.
  return `${day} ${time}`.replace(/ /g, " ");
}

// The store: reminders still to come, by thread, and the ones that came due,
// by thread, with the time each flagged it for Follow up. A flag that time
// is the reminder's; flagged again later, it's an ordinary flag.
const KEY = "observatory.reminders";
type Saved = { pending: Record<string, number>; fired: Record<string, number> };
const listeners = new Set<() => void>();
let version = 0;
let all: Saved = load();

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { pending: { ...raw?.pending }, fired: { ...raw?.fired } };
  } catch {
    return { pending: {}, fired: {} };
  }
}

// Set or cancelled in another window (a thread's own): take it up, since the
// clock is the main window's.
onOtherWindow(KEY, () => {
  all = load();
  version++;
  listeners.forEach((l) => l());
});

function write(next: Saved) {
  all = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Without storage, reminders last until the app quits.
  }
  version++;
  listeners.forEach((l) => l());
}

export function onReminders(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const remindersVersion = () => version;

/** Every reminder still to come. */
export function pendingReminders(): Reminder[] {
  return Object.entries(all.pending).map(([agent, at]) => ({ agent, at }));
}

/** When the thread's reminder is due, or null when it has none. */
export function reminderFor(agent: string): number | null {
  return all.pending[agent] ?? null;
}

/** Remind me about the thread at `at`, in place of any it had. */
export function setReminder(agent: string, at: number) {
  write({ ...all, pending: { ...all.pending, [agent]: at } });
}

export function clearReminder(agent: string) {
  if (all.pending[agent] === undefined) return;
  const pending = { ...all.pending };
  delete pending[agent];
  write({ ...all, pending });
}

/** The reminder came due and flagged the thread at `flaggedAt`. */
export function fired(agent: string, flaggedAt: number) {
  const pending = { ...all.pending };
  delete pending[agent];
  write({ pending, fired: { ...all.fired, [agent]: flaggedAt } });
}

/** Whether a thread's Follow up flag, set at `flaggedAt`, is a reminder's. */
export function isReminder(agent: string, flaggedAt: number | undefined): boolean {
  return flaggedAt !== undefined && all.fired[agent] === flaggedAt;
}

/** Forget the reminders that came due whose flag has gone or changed since,
 *  given each thread's flag time now. */
export function settleFired(flags: Record<string, number>) {
  const gone = Object.keys(all.fired).filter((agent) => flags[agent] !== all.fired[agent]);
  if (!gone.length) return;
  const kept = { ...all.fired };
  for (const agent of gone) delete kept[agent];
  write({ ...all, fired: kept });
}
