// A decision put off with Later, until a time you pick. The time is kept as
// the clock's own ("2026-12-25T09:00", no zone): 9 in the morning is 9
// wherever the machine is then. It's kept by card (InboxRail's keyOf), so a
// thread that asks something else meanwhile is back at once. Pure, tested in
// tests/laterTimes.test.mjs.

export interface PutOff {
  /** Local wall-clock time it's back, to the minute. */
  until: string;
  /** When it was put off, epoch ms. */
  at: number;
  /** Its thread, to say who's back. */
  name: string;
  /** You've been told it's back. */
  told?: true;
}
export type PutOffs = Record<string, PutOff>;

const two = (n: number) => String(n).padStart(2, "0");
/** A time as the clock says it, without a zone. */
export const wallClock = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
/** Read as local time, wherever that is now. */
export const untilMs = (until: string) => new Date(until).getTime();

const on = (now: Date, days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);

/** When it can come back: an hour on, this evening, tomorrow and Monday at 9. */
export function laterChoices(now: Date): { label: string; until: string }[] {
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { label: "In an hour", until: wallClock(new Date(now.getTime() + 3600_000)) },
    ...(now.getHours() < 17 ? [{ label: "This evening, 6 PM", until: wallClock(on(now, 0, 18)) }] : []),
    { label: "Tomorrow, 9 AM", until: wallClock(on(now, 1, 9)) },
    ...(toMonday > 1 ? [{ label: "Monday, 9 AM", until: wallClock(on(now, toMonday, 9)) }] : []),
  ];
}

/** "at 3:00 PM", "tomorrow at 9:00 AM", "Monday at 9:00 AM", "Jan 4 at 9:00 AM". */
export function backWhen(until: string, now: Date): string {
  const then = new Date(until);
  const days = Math.round((on(then, 0, 0).getTime() - on(now, 0, 0).getTime()) / 86_400_000);
  const day =
    days === 0 ? "" : days === 1 ? "tomorrow " : days > 1 && days < 7 ? `${then.toLocaleDateString("en-US", { weekday: "long" })} ` : `${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })} `;
  return `${day}at ${then.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

export const isOff = (p: PutOff | undefined, now: number): boolean => !!p && untilMs(p.until) > now;
export const isBack = (p: PutOff | undefined, now: number): boolean => !!p && untilMs(p.until) <= now;

/** When the next one is back, ms; null with none to wait for. */
export function nextBack(all: PutOffs, now: number): number | null {
  const times = Object.values(all).map((p) => untilMs(p.until)).filter((t) => t > now);
  return times.length ? Math.min(...times) : null;
}

/** Kept this long past its time, for a thread on a machine that's away. */
const FORGET_MS = 30 * 86_400_000;

export function readPutOffs(raw: string | null, now: number): PutOffs {
  try {
    const got: unknown = JSON.parse(raw ?? "{}");
    if (!got || typeof got !== "object" || Array.isArray(got)) return {};
    return Object.fromEntries(
      Object.entries(got as PutOffs).filter(([, p]) => typeof p?.until === "string" && typeof p.at === "number" && typeof p.name === "string" && untilMs(p.until) > now - FORGET_MS),
    );
  } catch {
    return {};
  }
}

/** `list` as the counts take it: what waits now, and what's put off. */
export function splitOff<T>(list: readonly T[], keyOf: (x: T) => string, all: PutOffs, now: number): { now: T[]; off: T[] } {
  const off = list.filter((x) => isOff(all[keyOf(x)], now));
  return { now: list.filter((x) => !off.includes(x)), off };
}
