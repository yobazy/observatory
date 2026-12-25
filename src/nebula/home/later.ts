// A question put off with Later on Home, until a time you pick. The time is
// kept as the clock's own ("2026-12-25T09:00", no zone): 9 in the morning is
// 9 wherever the machine is then, and after a restart. Only Home leaves it
// out meanwhile; it stays in Decisions, which says when it's back. One whose
// question changes comes back at once. Pure, tested in tests/homeDecideQueue.test.mjs.
import type { Waiting } from "../waiting.ts";
import { contentOf } from "./queue.ts";

export interface PutOff {
  /** Local wall-clock time it's back, to the minute. */
  until: string;
  /** What it asked (contentOf). */
  of: string;
  /** When it was put off, epoch ms. */
  at: number;
}

const two = (n: number) => String(n).padStart(2, "0");
/** A time as the clock says it, without a zone. */
export const wallClock = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
/** Read as local time, wherever that is now. */
export const untilMs = (until: string) => new Date(until).getTime();

export interface LaterChoice {
  label: string;
  until: string;
}

const at = (now: Date, days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);

/** When it can come back: an hour on, this evening, tomorrow and Monday at 9. */
export function laterChoices(now: Date): LaterChoice[] {
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { label: "In an hour", until: wallClock(new Date(now.getTime() + 3600_000)) },
    ...(now.getHours() < 17 ? [{ label: "This evening, 6 PM", until: wallClock(at(now, 0, 18)) }] : []),
    { label: "Tomorrow, 9 AM", until: wallClock(at(now, 1, 9)) },
    ...(toMonday > 1 ? [{ label: "Monday, 9 AM", until: wallClock(at(now, toMonday, 9)) }] : []),
  ];
}

const dayWords = (then: Date, now: Date): string => {
  const days = Math.round((at(then, 0, 0).getTime() - at(now, 0, 0).getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days < 7) return then.toLocaleDateString("en-US", { weekday: "long" });
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

/** "tomorrow at 9:00 AM" */
export function backWhen(until: string, now: Date): string {
  const then = new Date(until);
  return `${dayWords(then, now)} at ${then.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

/** Whether it's still put off: before its time, and asking the same thing. */
export const stillOff = (p: PutOff | undefined, w: Waiting, now: number): boolean => !!p && p.of === contentOf(w) && untilMs(p.until) > now;

/** How long a record is kept past its time, for a thread that's away. */
const FORGET_MS = 30 * 86_400_000;

export function readPutOffs(raw: string | null, now: number): Record<string, PutOff> {
  try {
    const got: unknown = JSON.parse(raw ?? "{}");
    if (!got || typeof got !== "object" || Array.isArray(got)) return {};
    return Object.fromEntries(
      Object.entries(got as Record<string, PutOff>).filter(
        ([, p]) => typeof p?.until === "string" && typeof p.of === "string" && typeof p.at === "number" && untilMs(p.until) > now - FORGET_MS,
      ),
    );
  } catch {
    return {};
  }
}

/** Where a run of decisions stopped: "2 sent · 1 saved for tomorrow". */
export function stopLine(sent: number, saved: readonly string[], now: Date): string {
  const days = [...new Set(saved.map((u) => dayWords(new Date(u), now)))];
  const off = saved.length && `${saved.length} saved for ${days.length > 1 ? "later" : days[0] === "today" ? "later today" : days[0]}`;
  return [sent && `${sent} sent`, off].filter(Boolean).join(" · ") || "Nothing needs you";
}
