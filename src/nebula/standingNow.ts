// A thread's label on the Mac: the shared rule (standing.ts) over what this
// app knows, which is what Decisions lists (decisions.ts) and the stop the
// limit bar shows (LimitCard.tsx). Every row, header and count that says how
// a thread stands asks here, so they agree.
import { useSyncExternalStore } from "react";
import { listedFor, useWaiting } from "./decisions";
import { healthOf, limitsSaid, onHealth } from "./healthLoad";
import { CONTINUE_TEXT } from "./limitCard";
import { shownLimit } from "./limitShown";
import { limitStands, loudest, standingOf, STANDING_WORD, stopOn, type Standing, type Stop } from "./standing";
import { statusLabel } from "./status";
import { onRateLimitHit } from "./statusHooksRunner";
import { getState, subscribe } from "./store";
import type { Agent } from "./types";
import type { Item } from "./itemsNow";

/** The stop it's at now, as the limit bar has it (LimitCard.tsx). */
function stopNow(a: Agent): Stop | null {
  if (a.archived) return null;
  const s = getState();
  const stop = stopOn(a, healthOf(a.id), shownLimit(s, a));
  return stop && { ...stop, queued: !!s.queue[a.id]?.some((q) => q.notBefore && q.text === CONTINUE_TEXT) };
}

export function standingNow(a: Agent, now = Date.now()): Standing | null {
  const stop = stopNow(a);
  return standingOf(a, { asks: listedFor(a.id), limit: stop && limitStands(stop, now).stands });
}

/** Whose label a piece of work's one row says. */
export const speaker = (item: Pick<Item, "threads" | "speaks">): Agent => loudest(item.threads, (t) => standingNow(t)) ?? item.speaks;

/** Its status in words, for a header, a row's tooltip or a list: what it
 *  asks for when its CLI says ("Needs you: permission"). */
export function threadLabel(a: Agent): string {
  const on = standingNow(a);
  return on === "limit" || (on && a.status !== "needs_feedback") ? STANDING_WORD[on] : statusLabel(a);
}

/** The status whose colour the label takes. */
export const labelTone = (a: Agent): Agent["status"] => (standingNow(a) ? "needs_feedback" : a.status);

// A limit's reset changes the label with nothing else moving.
const subs = new Set<() => void>();
let ticks = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let offs: (() => void)[] = [];
let seen: unknown[] = [];
/** setTimeout's longest wait. */
const LONGEST = 2 ** 31 - 1;

function arm() {
  clearTimeout(timer);
  const now = Date.now();
  const next = Object.values(getState().agents).flatMap((a) => {
    const stop = stopNow(a);
    return (stop && limitStands(stop, now).until) ?? [];
  });
  if (next.length)
    timer = setTimeout(again, Math.min(LONGEST, Math.min(...next) - now + 50));
}

function again() {
  ticks++;
  arm();
  subs.forEach((f) => f());
}

function look() {
  const s = getState();
  const now = [s.agents, s.limits, s.queue, limitsSaid()];
  if (now.every((v, i) => v === seen[i])) return;
  const said = now[3] !== seen[3];
  seen = now;
  arm();
  if (said) subs.forEach((f) => f());
}

function listen(f: () => void) {
  subs.add(f);
  if (subs.size === 1) {
    offs = [subscribe(look), onHealth(look), onRateLimitHit(again)];
    look();
  }
  return () => {
    subs.delete(f);
    if (subs.size) return;
    offs.forEach((off) => off());
    clearTimeout(timer);
    seen = [];
  };
}

/** Draw again when a label could change with no thread's status moving: a
 *  question listed, answered or put away, and a limit reached or reset. */
export function useStandings() {
  useWaiting();
  useSyncExternalStore(listen, () => `${ticks} ${limitsSaid()}`);
}
