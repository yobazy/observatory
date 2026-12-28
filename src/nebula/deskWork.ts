// A project's work for its lead's desk (S149), from the app's state: what's
// in hand, what's stalled or left over (deskLeft.ts), and the line of facts.
// DeskWork.tsx draws it.
import { treeName } from "./copies";
import { keptWhy } from "./autocleanNote";
import { groupsNow, itemOf, itemsIn } from "./itemsNow";
import { asOne } from "./workItems";
import { leftRows, type LeftRow } from "./deskLeft";
import type { Stage, StageCard } from "./stages";
import { cardsOf } from "./stagesNow";
import { reachable } from "./stallNews";
import { listedProject, threadAgents, type State } from "./store";
import type { Agent } from "./types";

const DAY = 24 * 60 * 60_000;

export type Lane = Exclude<Stage, "quiet"> | "failed" | "unread";
interface Row {
  key: string;
  lane: Lane;
  title: string;
  branch: string | null;
  agent: Agent | undefined;
  card: StageCard | null;
  at: number;
}

export interface Work {
  rows: Row[];
  cards: StageCard[];
  /** What's stalled, and the worktrees nobody is on (deskLeft.ts). */
  left: LeftRow[];
  /** Branches nobody is on that nothing can be said of yet, or just left. */
  quiet: number;
  /** "2 working, 1 check failing": where things are, from the app. */
  facts: { text: string; tone: "wait" | "bad" | "" }[];
}

export function workOf(s: State, projectId: string, now: number): Work {
  const cards = cardsOf(s, now).filter((c) => c.project === projectId);
  const rows: Row[] = cards.flatMap((card) => {
    // Under way with nobody on it counts as quiet.
    if (card.stage === "quiet" || (card.idle && !card.pr) || (card.stage === "merged" && now - card.since > DAY)) return [];
    const thread = card.thread ? s.agents[card.thread.id] : undefined;
    const agent = thread && asOne(itemOf(s, thread));
    const lane = card.stage === "needs" && card.opens?.status === "finished" ? "unread" : card.stage;
    return [{ key: card.worktree, lane, title: agent?.name ?? card.branch, branch: agent ? card.branch : null, agent, card, at: card.since }];
  });
  const open = threadAgents(s).filter((a) => !a.archived);
  for (const item of itemsIn(s, open)) {
    const a = asOne(item);
    const wt = s.worktrees[item.group.worktree];
    if (!wt || listedProject(s, wt.project_id) !== projectId) continue;
    // The builder, or its latest review, with nobody at work on it since.
    const ended = [item.builder, item.reviewers.at(-1)].find((t) => t?.status === "terminated" && now - t.status_changed_at < DAY);
    if (ended && !item.threads.some((t) => t.status === "running" || t.status === "needs_feedback")) {
      const at = rows.findIndex((r) => r.card?.worktree === wt.id && r.agent?.id === a.id && r.lane !== "ready");
      if (at >= 0 && item.threads.length > 1) rows.splice(at, 1);
      rows.push({ key: a.id, lane: "failed", title: a.name, branch: treeName(wt), agent: { ...ended, name: item.lead.name }, card: null, at: ended.status_changed_at });
      continue;
    }
    if (!wt.is_main) continue;
    const lane = a.status === "needs_feedback" ? "needs" : a.status === "running" ? "working" : null;
    if (lane) rows.push({ key: a.id, lane, title: a.name, branch: treeName(wt), agent: a, card: null, at: a.status_changed_at });
  }
  // Counted before they give way: a ready PR, or one failing its checks, is
  // that whether or not its thread was cut off.
  const count = (lane: Lane) => rows.filter((r) => r.lane === lane).length;
  const ready = count("ready");
  const failing = rows.filter((r) => r.card?.pr?.state === "open" && r.card.pr.checks === "failing").length;
  const trees = Object.values(s.worktrees).filter((w) => listedProject(s, w.project_id) === projectId);
  // A merged one gives way to Left over once the app's own clean up has had
  // its turn, and a branch whose thread was cut off to Stalled.
  const inHand = rows.filter((r) => r.lane !== "merged").map((r) => (r.card ? r.card.worktree : r.agent!.worktree_id));
  const left = leftRows({ worktrees: trees, nameOf: (wt) => treeName(s.worktrees[wt.id]), threads: threadAgents(s), git: s.git, prs: s.prs, shown: new Set(inHand), reachable: (id) => reachable(s, id), kept: (id) => keptWhy(s, id), now, groups: groupsNow(s) });
  const taken = new Set(left.map((l) => l.worktree));
  const kept = rows.filter((r) => !r.card || !taken.has(r.card.worktree) || r.lane === "needs" || r.lane === "unread" || r.lane === "working");
  rows.splice(0, rows.length, ...kept);
  rows.sort((a, b) => b.at - a.at);
  const n = (lane: Lane) => rows.filter((r) => r.lane === lane).length;
  const facts: Work["facts"] = [];
  if (n("working")) facts.push({ text: `${n("working")} working`, tone: "" });
  if (n("failed")) facts.push({ text: `${n("failed")} stopped with an error`, tone: "bad" });
  const stalled = left.filter((l) => l.lane === "stalled").length;
  if (stalled) facts.push({ text: `${stalled} stalled`, tone: "wait" });
  if (failing) facts.push({ text: `${failing} failing ${failing === 1 ? "check" : "checks"}`, tone: "bad" });
  if (ready) facts.push({ text: `${ready} ready to merge`, tone: "" });
  if (n("needs")) facts.push({ text: `${n("needs")} ${n("needs") === 1 ? "thread waits" : "threads wait"} on you`, tone: "wait" });
  if (left.length > stalled) facts.push({ text: `${left.length - stalled} left over`, tone: "" });
  return { rows, cards, left, quiet: cards.filter((c) => !taken.has(c.worktree) && (c.stage === "quiet" || (c.idle && !c.pr))).length, facts };
}
