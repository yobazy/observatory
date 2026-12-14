// The Inbox: one feed of what needs you, across projects, built from the
// same lists the By status lanes read (Waiting on you, While you were away,
// Follow up). A thread shows once, as the most urgent thing it is: waiting
// on you, then finished while you were away, then flagged to follow up.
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
  return [...first.sort(newest), ...rest.sort(newest)];
}
