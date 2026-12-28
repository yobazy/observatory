// What a thread's label says on the phone: the rule the Mac's goes by
// (standing.ts), over what this phone knows, which is what Decisions lists
// (decisions.ts) and what each machine says of a usage limit (health.ts).
// Rows, marks, the header and the line at a thread's foot all ask here.
import { useEffect, useState } from "react";
import { limitStands, standingOf, STANDING_WORD, type Standing, type Stop } from "@shared/nebula/standing";
import { threadKey } from "@shared/nebula/projectThreads";
import type { ThreadHealth } from "@shared/nebula/sessionHealth";
import type { Agent, AgentStatus } from "@shared/nebula/types";
import { useGated } from "./asleep";
import { asksOf, onDecisions } from "./decisions";
import { onHealth, threadHealthOf } from "./health";
import { statusWord } from "./home";
import { getApp, subscribe } from "./store";

type Thread = Pick<Agent, "id" | "status" | "status_changed_at" | "archived">;

/** The usage limit it's stopped at: the one its log ends on, else (a CLI
 *  whose log doesn't say, or an older machine) the one its continue is for,
 *  until that goes. Null once a later turn is under way. A Claude thread at
 *  its limit still counts as running to nebula, since before it stopped. */
export function stopOn(a: Thread, h: ThreadHealth | null): Stop | null {
  const c = h?.continue;
  const l = h?.limit ?? (c && c.state !== "sent" ? { text: c.text, at: c.stopAt } : null);
  if (!l || (a.status === "running" && a.status_changed_at > l.at)) return null;
  return { text: l.text, at: l.at, auto: c };
}

/** `until`: when the clock alone changes it. */
function standsAt(hostId: string, a: Thread, now: number): { standing: Standing | null; until: number | null } {
  const stop = stopOn(a, threadHealthOf(hostId, a.id));
  const limit = stop && limitStands(stop, now);
  return { standing: standingOf(a, { asks: asksOf(threadKey(hostId, a.id)), limit: limit && limit.stands }), until: limit && limit.until };
}

/** Its status as far as this phone can vouch for it. Decisions leaves out a
 *  machine that's away, so whether one of its finished threads asked you
 *  something isn't known: it's offline, not done. */
export function statusNow(hostId: string, a: Thread): AgentStatus {
  const l = getApp().live[hostId];
  return a.status === "finished" && !a.archived && l && (l.socket !== "up" || l.world.link.state === "disconnected") ? "disconnected" : a.status;
}

const listen = (f: () => void) => {
  const offs = [onHealth(f), onDecisions(f), subscribe(f)];
  return () => offs.forEach((off) => off());
};

/** setTimeout's longest wait. */
const LONGEST = 2 ** 31 - 1;

/** What `read` says now, read again when `until` comes. */
function useOnClock<T extends string>(read: (now: number) => { says: T; until: number | null }): T {
  const [, tick] = useState(0);
  const both = useGated(listen, () => {
    const r = read(Date.now());
    return `${r.until ?? ""}|${r.says}`;
  });
  const cut = both.indexOf("|");
  const until = both.slice(0, cut);
  useEffect(() => {
    if (!until) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(LONGEST, Math.max(0, Number(until) - Date.now()) + 50));
    return () => clearTimeout(t);
  }, [until]);
  return both.slice(cut + 1) as T;
}

const soonest = (all: (number | null)[]) => all.reduce((a, b) => (a === null ? b : b === null ? a : Math.min(a, b)), null);

/** What a thread's label says over its status, or null. */
export function useStanding(hostId: string | undefined, a: Thread): Standing | null {
  const says = useOnClock<Standing | "">((now) => {
    const { standing, until } = hostId ? standsAt(hostId, a, now) : { standing: null, until: null };
    return { says: standing ?? "", until };
  });
  return says || null;
}

/** Of a piece of work's threads, the one whose label speaks for the row: a
 *  question first, then a limit. */
export function useLoudest<T extends Thread>(hostId: string | undefined, threads: readonly T[]): { standing: Standing; thread: T } | null {
  const says = useOnClock((now) => {
    const all = hostId ? threads.map((a) => ({ id: a.id, ...standsAt(hostId, a, now) })) : [];
    const top = all.find((x) => x.standing === "needs") ?? all.find((x) => x.standing);
    return { says: top ? `${top.standing} ${top.id}` : "", until: soonest(all.map((x) => x.until)) };
  });
  const [standing, id] = says.split(" ");
  const thread = threads.find((a) => a.id === id);
  return thread ? { standing: standing as Standing, thread } : null;
}

/** Its label, in words. */
export function useThreadWord(hostId: string, a: Thread): string {
  const standing = useStanding(hostId, a);
  const status = useGated(listen, () => statusNow(hostId, a));
  return standing ? STANDING_WORD[standing] : statusWord(status);
}

/** Every machine's threads whose label says Limit reached (`limited`), and
 *  those nebula has at work that wait for your Continue since their limit
 *  reset (`waits`), by threadKey, as one string: the same until one changes. */
export function useStops(): string {
  return useOnClock((now) => {
    const all = Object.entries(getApp().live).flatMap(([hostId, l]) =>
      Object.values(l.world.agents).flatMap((a) => (stopOn(a, threadHealthOf(hostId, a.id)) ? [{ a, key: threadKey(hostId, a.id), ...standsAt(hostId, a, now) }] : [])),
    );
    const limited = all.filter((x) => x.standing === "limit").map((x) => x.key);
    const waits = all.filter((x) => x.standing === "needs" && x.a.status === "running").map((x) => x.key);
    return { says: JSON.stringify([limited, waits]), until: soonest(all.map((x) => x.until)) };
  });
}
/** useStops, read back. */
export function stopsIn(says: string): { limited: ReadonlySet<string>; waits: ReadonlySet<string> } {
  const [limited, waits] = JSON.parse(says) as [string[], string[]];
  return { limited: new Set(limited), waits: new Set(waits) };
}
