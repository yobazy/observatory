// The Inbox: one feed of what needs you, across projects, built from the
// same lists the By status lanes read (Waiting on you, While you were away,
// Follow up). A thread shows once, as the most urgent thing it is: asking
// you something (a prompt, or a question its last reply left open), then finished while you were away, then flagged to follow up.
// Waiting rows come first, then the rest, each newest first. Kept free of
// the app so its tests run under plain Node.
import type { Agent } from "./types.ts";

export type FeedKind = "waiting" | "finished" | "followup";
export type FeedRow = { agent: Agent; kind: FeedKind; at: number };

/** What a thread wants of you, the most urgent first: waiting on you, then
 *  finished or failed and not read, then flagged to follow up; null for
 *  nothing, or once it's archived. The Inbox's lanes, waitingAgents
 *  (store.ts) and the Matrix's work in motion (riceMotion.ts, S112) read
 *  it here, so they agree. `status` is as the app shows it (holds.ts). */
export type NeedsYou = "waiting" | "unread" | "followup";
export function needsYou(a: Pick<Agent, "archived" | "status" | "unseen">, followedUp = false): NeedsYou | null {
  if (a.archived) return null;
  if (a.status === "needs_feedback") return "waiting";
  if (a.unseen && (a.status === "finished" || a.status === "terminated")) return "unread";
  return followedUp ? "followup" : null;
}

/** What finished, or failed, since `since`, that you haven't looked at yet
 *  (the old While you were away card's rule). None while there's no `since`. */
export function awayAgents(agents: Agent[], since: number | null): Agent[] {
  if (since === null) return [];
  return agents.filter((a) => needsYou(a) === "unread" && a.status_changed_at >= since);
}

export function inboxFeed(waiting: Agent[], away: Agent[], followUps: { agent: Agent; at: number }[]): FeedRow[] {
  const seen = new Set<string>();
  const take = (rows: FeedRow[]) =>
    rows.filter((r) => {
      if (seen.has(r.agent.id)) return false;
      seen.add(r.agent.id);
      return true;
    });
  const newest = (a: FeedRow, b: FeedRow) => b.at - a.at;
  // As Decisions has them: a prompt holds up a turn under way.
  const asked = (a: FeedRow, b: FeedRow) => Number(b.agent.status === "needs_feedback") - Number(a.agent.status === "needs_feedback") || newest(a, b);
  const first = take(waiting.filter((a) => !a.archived).map((agent) => ({ agent, kind: "waiting" as const, at: agent.status_changed_at })));
  const rest = [
    ...take(away.map((agent) => ({ agent, kind: "finished" as const, at: agent.status_changed_at }))),
    // One waiting on you is in the rows above already; an archived one can
    // still be flagged, and says so.
    ...take(
      followUps
        .filter(({ agent }) => agent.status !== "needs_feedback" || agent.archived)
        .map(({ agent, at }) => ({ agent, kind: "followup" as const, at })),
    ),
  ];
  return [...first.sort(asked), ...rest.sort(newest)];
}

/** The feed with one row per piece of work (S161): its threads' most urgent
 *  row, where that stood. The others are still in `rest`, so what else waits
 *  there can be said. */
export function feedItems<K>(rows: FeedRow[], keyOf: (a: Agent) => K): (FeedRow & { rest: FeedRow[] })[] {
  const by = new Map<K, FeedRow & { rest: FeedRow[] }>();
  for (const r of rows) {
    const got = by.get(keyOf(r.agent));
    if (got) got.rest.push(r);
    else by.set(keyOf(r.agent), { ...r, rest: [] });
  }
  return [...by.values()];
}

export type FeedGroupKey = "waiting" | "today" | "yesterday" | "week" | "earlier";
export type FeedGroup<R extends FeedRow = FeedRow> = { key: FeedGroupKey; rows: R[] };

/** The feed under small headings, keeping its order: what's waiting on you
 *  first, as one group, then the rest by the day of its time, in this
 *  machine's time zone (`now` and the rows' times in ms): today, yesterday,
 *  earlier this week (from `weekStart`, the locale's first day of the week,
 *  0 Sunday to 6 Saturday, up to yesterday), then earlier. Empty groups are
 *  left out. */
export function feedGroups<R extends FeedRow>(rows: R[], now: number, weekStart = 1): FeedGroup<R>[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const daysBack = (n: number) => {
    const d = new Date(midnight);
    d.setDate(d.getDate() - n);
    return d.getTime();
  };
  const today = midnight.getTime();
  const yesterday = daysBack(1);
  // Today's place in the week; on its first day, the week is today alone.
  const week = daysBack((midnight.getDay() - weekStart + 7) % 7);
  const keyOf = (r: FeedRow): FeedGroupKey =>
    r.kind === "waiting" ? "waiting" : r.at >= today ? "today" : r.at >= yesterday ? "yesterday" : r.at >= week ? "week" : "earlier";
  const groups: FeedGroup<R>[] = [];
  for (const r of rows) {
    const key = keyOf(r);
    const group = groups.find((g) => g.key === key);
    if (group) group.rows.push(r);
    else groups.push({ key, rows: [r] });
  }
  return groups;
}

/** A row's time as its heading leaves it to say: how long ago, today and
 *  while waiting ("4m", "3h"); the time of day yesterday ("22:31"); the
 *  weekday earlier this week ("Thu"); the date before that ("3 Dec"). */
export function feedTime(key: FeedGroupKey, at: number, ago: (at: number) => string, locale?: string): string {
  const d = new Date(at);
  if (key === "yesterday") return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (key === "week") return d.toLocaleDateString(locale, { weekday: "short" });
  if (key === "earlier") return d.toLocaleDateString(locale, { day: "numeric", month: "short" });
  return ago(at);
}
