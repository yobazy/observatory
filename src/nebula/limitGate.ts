// A Claude thread stopped at its plan's usage limit has Claude Code's own menu
// over its input box: what's typed then picks from it, and two of its rows
// cost money. So before a message goes in, the thread's machine reads its
// screen, and closes the menu once the plan has room (src-tauri health/
// limit_open.rs, `open_limit_menu`). This is the pure part both apps share:
// what came of that, in words, and when to ask again. The phone imports it as
// `@shared/nebula/limitGate`.
import type { LimitNow } from "./sessionHealth.ts";

/** What the machine answers (limit_open.rs Opened). */
export type Opened =
  | { state: "none" }
  | { state: "open" }
  | { state: "full"; until: number | null }
  | { state: "odd"; why: string }
  | { state: "busy" };

/** A message not typed because its thread is at a usage limit: it's held, and
 *  goes once it can. The message says why. */
export class HeldAtLimit extends Error {}

/** "Dec 27, 1:35 AM", with no "at" or weekday: read by a lead, days later. */
const day = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ");

/** Why a message can't go in now, or null when it can. */
export function heldWhy(o: Opened, now = Date.now()): string | null {
  switch (o.state) {
    case "full":
      return o.until && o.until > now ? `its plan's usage limit is used up until ${day(o.until)}` : "its plan's usage limit is used up";
    case "odd":
      return `it needs the user: ${o.why}`;
    case "busy":
      return "its usage-limit menu is being closed";
    default:
      return null;
  }
}

/** The error a sender shows for that: a menu it can't make out may be
 *  another than the limit's. */
export const heldError = (name: string, why: string): string => (/^it needs the user/.test(why) ? `${name} can't take a message: ${why}` : `${name} is stopped at a usage limit: ${why}`);

/** The same, from what the machine last said of the thread by itself. */
export function limitHolds(l: LimitNow | null | undefined, now = Date.now()): string | null {
  if (!l) return null;
  if (l.odd) return heldWhy({ state: "odd", why: l.odd }, now);
  return l.full === false ? null : heldWhy({ state: "full", until: l.until }, now);
}

/** How long a message held at a limit waits before the machine is asked again,
 *  when it hasn't said there's room: it reads the plan again as it answers. */
const ASK_AGAIN_MS = 60_000;
/** And when it has. */
const TRY_AGAIN_MS = 10_000;

/** Whether to try a held message now, last tried at `last`. */
export function triesNow(l: LimitNow | null | undefined, last: number | undefined, now = Date.now()): boolean {
  return now - (last ?? 0) >= (l && l.full === false && !l.odd ? TRY_AGAIN_MS : ASK_AGAIN_MS);
}

/** Whether a screen may have the menu on it, for a machine whose Observatory
 *  can't be asked: any sign of it is enough to type nothing. */
export const looksLikeMenu = (lines: readonly string[]) => /Stop and wait for\s+limit to\s+reset|Wait here, then\s+continue/.test(lines.join(" ").replace(/\s+/g, " "));

/** What the queue's row says of a message held so. */
export function heldLine(l: LimitNow | null | undefined, when: (ms: number) => string, now = Date.now(), why: string | null = null): string {
  // What stopped its last try, when that wasn't the plan: a line in its box.
  if (!l?.odd && why && /^it needs the user: /.test(why)) return `Held: ${why.replace(/^it needs the user: /, "")}. See its terminal`;
  if (l?.odd) return "Held: its usage-limit menu needs you. Answer it in the terminal";
  if (l?.full === false) return "Held at a usage limit. There's room again, so it goes in a moment";
  return l?.until && l.until > now ? `Held until the usage limit resets ${when(l.until)}, or sooner if it does` : "Held until the usage limit resets";
}
