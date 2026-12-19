// When the phone buzzes (S98): quiet hours, what pushes at once, the
// check-ins and the morning brief, kept per machine in its desktop prefs.
// The phone's Settings › Notifications writes them (write_desktop_prefs),
// the desktop's Settings › Notifications shows them and holds its own
// banners in the quiet hours, and `observatory serve` (serve/schedule.rs)
// reads the same keys with the same defaults. Pure, so its tests run under
// Node.

/** As kept in desktop.json; each unset key is its default. */
export interface PushPrefKeys {
  /** Quiet hours, "HH:MM" local: 22:00 and 08:00 when unset. */
  quietFrom?: string;
  quietTo?: string;
  /** False turns quiet hours off; on when unset. */
  quietHours?: boolean;
  /** The days a quiet stretch starts on, 0 Sunday to 6 Saturday; every day when unset. */
  quietDays?: number[];
  /** Pushed at once: waiting on you (on), stopped with an error (on), finished (off: gathered into check-ins). */
  pushWaiting?: boolean;
  pushStopped?: boolean;
  pushFinished?: boolean;
  /** Check-in times, "HH:MM"; 12:00 and 17:00 when unset, none when empty. */
  checkIns?: string[];
  /** The morning brief: off until turned on, at 08:30. */
  briefOn?: boolean;
  briefAt?: string;
  /** The machine the assistant lives on, as the phone last said (S97), so
   *  a machine that isn't it leaves finished threads to its check-ins. */
  assistantHome?: string;
  /** Whether this machine runs the assistant (src-tauri's `on_in`); unset is
   *  its default, on for Linux. */
  assistantOn?: boolean;
}

export interface PushPrefs {
  quietOn: boolean;
  quietFrom: string;
  quietTo: string;
  /** Sunday first. */
  quietDays: boolean[];
  pushWaiting: boolean;
  pushStopped: boolean;
  pushFinished: boolean;
  checkIns: string[];
  briefOn: boolean;
  briefAt: string;
}

export const QUIET_FROM = "22:00";
export const QUIET_TO = "08:00";
export const CHECK_INS = ["12:00", "17:00"];
export const BRIEF_AT = "08:30";
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Minutes since midnight for "HH:MM"; null when malformed. */
export function minutesOf(t: unknown): number | null {
  const m = typeof t === "string" ? t.match(/^(\d{1,2}):(\d{2})$/) : null;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** "8:05" as "08:05". */
export function hhmm(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

const time = (v: unknown, def: string) => {
  const m = minutesOf(v);
  return m === null ? def : hhmm(m);
};

/** The prefs with every default filled in. */
export function readPushPrefs(p: PushPrefKeys | Record<string, unknown>): PushPrefs {
  const k = p as PushPrefKeys;
  const days = Array.isArray(k.quietDays) ? k.quietDays.filter((d) => Number.isInteger(d) && d >= 0 && d < 7) : null;
  const checks = Array.isArray(k.checkIns) ? k.checkIns.map((t) => minutesOf(t)).filter((m): m is number => m !== null) : null;
  return {
    quietOn: k.quietHours !== false,
    quietFrom: time(k.quietFrom, QUIET_FROM),
    quietTo: time(k.quietTo, QUIET_TO),
    quietDays: [0, 1, 2, 3, 4, 5, 6].map((d) => !days || days.includes(d)),
    pushWaiting: k.pushWaiting !== false,
    pushStopped: k.pushStopped !== false,
    pushFinished: k.pushFinished === true,
    checkIns: checks ? [...new Set(checks)].sort((a, b) => a - b).map(hhmm) : [...CHECK_INS],
    briefOn: k.briefOn === true,
    briefAt: time(k.briefAt, BRIEF_AT),
  };
}

/** Whether `now` (local) is in the quiet hours: from `quietFrom` on a day
 *  they're set for, to `quietTo`, which may be the next morning. */
export function quietAt(p: PushPrefs, now: Date): boolean {
  if (!p.quietOn) return false;
  const from = minutesOf(p.quietFrom)!;
  const to = minutesOf(p.quietTo)!;
  if (from === to) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  const day = now.getDay();
  if (from < to) return p.quietDays[day] && m >= from && m < to;
  return (m >= from && p.quietDays[day]) || (m < to && p.quietDays[(day + 6) % 7]);
}

/** "Every day", "Weekdays", "Weekends", "Mon, Wed, Fri", "No days". */
export function daysWords(days: boolean[]): string {
  const on = days.flatMap((d, i) => (d ? [i] : []));
  if (on.length === 7) return "Every day";
  if (!on.length) return "No days";
  const key = on.join("");
  if (key === "12345") return "Weekdays";
  if (key === "06") return "Weekends";
  // Monday first, as a week reads.
  return [...on.filter((d) => d > 0), ...on.filter((d) => d === 0)].map((d) => DAY_SHORT[d]).join(", ");
}

/** "22:00 to 08:00, every day", or "Off". */
export function quietWords(p: PushPrefs): string {
  if (!p.quietOn) return "Off";
  return `${p.quietFrom} to ${p.quietTo}${p.quietDays.every(Boolean) ? "" : `, ${daysWords(p.quietDays).toLowerCase()}`}`;
}

/** "12:00 and 17:00", "None". */
export function checkInWords(times: string[]): string {
  if (!times.length) return "None";
  if (times.length === 1) return times[0];
  return `${times.slice(0, -1).join(", ")} and ${times[times.length - 1]}`;
}

/** "At 08:30", or "Off". */
export function briefWords(p: PushPrefs): string {
  return p.briefOn ? `At ${p.briefAt}` : "Off";
}

/** What pushes at once, in a line: "Waiting on you, stopped with an error". */
export function nowWords(p: PushPrefs): string {
  const on = [p.pushWaiting && "waiting on you", p.pushStopped && "stopped with an error", p.pushFinished && "finished"].filter(Boolean) as string[];
  if (!on.length) return "Nothing: all in check-ins";
  const s = on.join(", ");
  return s[0].toUpperCase() + s.slice(1);
}

/** A change to one setting, as `write_desktop_prefs` takes it: the keys
 *  set, and the ones put back to their defaults (removed). */
export interface PrefPatch {
  prefs: PushPrefKeys;
  removed: (keyof PushPrefKeys)[];
}

/** Set `key` to `value`, or remove it when that's its default, so an
 *  untouched machine keeps following the defaults. */
export function patchOf<K extends keyof PushPrefKeys>(key: K, value: PushPrefKeys[K]): PrefPatch {
  const defaults: PushPrefKeys = {
    quietFrom: QUIET_FROM,
    quietTo: QUIET_TO,
    quietHours: true,
    pushWaiting: true,
    pushStopped: true,
    pushFinished: false,
    briefOn: false,
    briefAt: BRIEF_AT,
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let isDefault = key in defaults && same(defaults[key], value);
  if (key === "quietDays") isDefault = Array.isArray(value) && value.length === 7 && new Set(value).size === 7;
  if (key === "checkIns") isDefault = same(value, CHECK_INS);
  if (value === undefined || isDefault) return { prefs: {}, removed: [key] };
  return { prefs: { [key]: value } as PushPrefKeys, removed: [] };
}

/** `days` as kept: the numbers of the days that are on. */
export const daysKept = (days: boolean[]) => days.flatMap((d, i) => (d ? [i] : []));
