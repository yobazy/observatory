// Moving the assistant between machines (Settings › Assistant), and keeping
// this Mac's idea of where it lives to what the machines say. Each machine's
// prefs say whether its serve keeps the assistant, so a move is a write to
// every one. Pure: who does the writing is handed in, so its tests run under
// Node.
import type { AssistantStatus } from "./assistantStatus.ts";

/** Where it can live: a machine by name, this one, or nowhere. */
export type Home = { machine: string } | "here" | "off";
export const sameHome = (a: Home, b: Home) => (typeof a === "object" && typeof b === "object" ? a.machine === b.machine : a === b);

export interface MoveDeps {
  machines: readonly string[];
  up: (machine: string) => boolean;
  /** Tell a machine whether it keeps the assistant, given where it lives. */
  tell: (machine: string, keeps: boolean, home: Home) => Promise<unknown>;
  /** Save the same in this machine's own prefs. */
  save: (home: Home) => Promise<unknown>;
}

export interface Moved {
  ok: boolean;
  /** Machines that may keep running one, as they couldn't be told not to. */
  left: string[];
  /** The old home, when it couldn't be told it keeps it after all: none may be running. */
  lost: string | null;
  /** This machine was its home and couldn't save that it still is: none may be running. */
  unsaved?: true;
}

/** Move it from `from` to `to`. Everything it leaves is told first and the
 *  new home last, so two never run at once; a home that can't be told, or an
 *  old one that's there but won't stop, puts the old one back. One that didn't answer may have heard all the same. */
export async function moveAssistant(from: Home, to: Home, d: MoveDeps): Promise<Moved> {
  const old = typeof from === "object" ? from.machine : null;
  const say = async (home: Home, stopping = false): Promise<{ missed: string[]; saved: boolean; refused?: true }> => {
    const missed: string[] = [];
    let saved = true;
    const others = d.machines.filter((m) => !sameHome({ machine: m }, home));
    const here = () => d.save(home).catch(() => (saved = false));
    const one = async (m: string) => {
      if (!d.up(m)) missed.push(m);
      else await d.tell(m, sameHome({ machine: m }, home), home).catch(() => missed.push(m));
    };
    if (home !== "here") await here();
    // Not on to a new home while this machine still thinks it keeps it.
    if (!saved && stopping) return { missed, saved };
    for (const m of others) {
      await one(m);
      if (stopping && m === old && missed.includes(m) && d.up(m)) return { missed, saved, refused: true };
    }
    if (typeof home === "object") await one(home.machine);
    if (home === "here") await here();
    return { missed, saved };
  };
  const target = typeof to === "object" ? to.machine : null;
  const there = await say(to, true);
  if (there.saved && !there.refused && !(target && there.missed.includes(target))) return { ok: true, left: there.missed.filter((m) => m === old), lost: null };
  const back = await say(from);
  return { ok: false, left: [...new Set([...(target && there.missed.includes(target) && d.up(target) ? [target] : []), ...back.missed.filter((m) => m === target)])], lost: old && back.missed.includes(old) && (there.refused || !there.missed.includes(old)) ? old : null, ...(from === "here" && !back.saved ? { unsaved: true as const } : {}) };
}

/** Where the machines say it lives, when this Mac's prefs (`home`) have it
 *  elsewhere: moved, turned on or turned off from the phone while this Mac
 *  slept. Null when they agree, or its home can't say. `left`: ones this Mac
 *  turned off that haven't heard yet, so theirs isn't news. */
export function movedTo(home: Home, statuses: Readonly<Record<string, AssistantStatus | null>>, left: readonly string[] = []): Home | null {
  const on = Object.keys(statuses).filter((m) => statuses[m]?.on && !left.includes(m));
  if (typeof home !== "object") {
    // One that's on only as nobody said otherwise (a serve on Linux) doesn't take it from this Mac.
    const taken = home === "off" ? on : on.filter((m) => statuses[m]?.home);
    return taken.length === 1 ? { machine: taken[0] } : null;
  }
  const at = statuses[home.machine];
  if (!at || at.on) return null;
  // A home it names that this Mac knows none of by status isn't a "nowhere".
  return on.length === 1 ? { machine: on[0] } : on.length || at.home ? null : "off";
}

/** Whether a move the app quit during is still to finish: nothing runs one,
 *  and both ends have said so. One the old home still runs never started. */
export function unfinished(move: { from: Home; to: Home }, statuses: Readonly<Record<string, AssistantStatus | null>>): boolean {
  const ends = [move.from, move.to].flatMap((h) => (typeof h === "object" ? [h.machine] : []));
  return move.to !== "off" && ends.every((m) => statuses[m]) && !Object.values(statuses).some((s) => s?.on);
}

/** Those of `left` that do still run one while its home does too: to be told again. */
export const stillOn = (left: readonly string[], home: string | null, statuses: Readonly<Record<string, AssistantStatus | null>>) =>
  left.filter((m) => m !== home && statuses[m]?.on && (home === null || statuses[home]?.on));

/** Tell each of `machines` not to run one, stopping once `current` says a move
 *  has begun: what follows was worked out before it. True when it got to the end. */
export async function tellOff(machines: readonly string[], tell: (machine: string) => Promise<unknown>, current: () => boolean): Promise<boolean> {
  for (const m of machines) {
    if (!current()) return false;
    await tell(m).catch(() => {});
  }
  return current();
}

/** Machines running one only as nobody has told them where it lives (a serve
 *  on Linux does, unasked), while its home runs it: to be told not to. */
export const strays = (home: string | "here" | null, statuses: Readonly<Record<string, AssistantStatus | null>>) =>
  home === null ? [] : Object.keys(statuses).filter((m) => m !== home && statuses[m]?.on && !statuses[m]!.home && (home === "here" || statuses[home]?.on));
