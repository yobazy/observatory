// Work items (workItems.ts, S161) across machines, for the phone: its lists
// of threads and tasks with one row per piece of work, titled by the
// builder, and where each stands in a line (workStage.ts). Pure, so its
// tests run under Node.
import { threadKey, type HostThread, type ThreadWorld } from "./projectThreads.ts";
import type { PullRequest } from "./prFold.ts";
import { type Task, type Why } from "./taskStates.ts";
import type { Agent } from "./types.ts";
import { asOne, itemsOf, primaryOf, workGroups, type WorkGroup, type WorkItem } from "./workItems.ts";
import { STAGE_LABEL, stageOf, type StageNow } from "./workStage.ts";

/** A branch's pull request as last read: null for none, unset when unknown. */
export type PrOf = (hostId: string, worktreeId: string) => PullRequest | null | undefined;

/** A machine's threads by piece of work. */
export const hostGroups = (hostId: string, w: ThreadWorld, prOf: PrOf): Map<string, WorkGroup> =>
  workGroups(Object.values(w.agents), { worktrees: w.worktrees, prOf: (id) => prOf(hostId, id)?.number ?? null });

/** What a row adds for the work it's of. */
export interface OfItem {
  /** Where the work stands; null when there's nothing sure to say. */
  stage: StageNow | null;
  /** The row shows a review's status or question, not its builder's. */
  fromReview: boolean;
  /** Its threads, the builder first: what archiving the row archives. */
  members: Agent[];
  /** The thread its actions are for, as it is: the builder, or a review with none. */
  lead: Agent;
  /** The thread whose status it shows, as it is. */
  shown: Agent;
}

const NONE: ReadonlySet<string> = new Set();

/** Where a group's work stands, from the machine's world. `limited`: the
 *  threads whose label says Limit reached, by threadKey. */
export function hostStage(hostId: string, w: ThreadWorld, groups: ReadonlyMap<string, WorkGroup>, g: WorkGroup, prOf: PrOf, limited: ReadonlySet<string> = NONE): StageNow | null {
  if (w.worktrees[g.worktree]?.is_main !== false) return null;
  const isOpen = (x: WorkGroup) => [x.builder, ...x.reviewers].some((id) => id && w.agents[id] && !w.agents[id].archived);
  const here = [...new Set(groups.values())].filter((x) => x.worktree === g.worktree);
  const open = here.filter(isOpen);
  if (primaryOf(g.worktree, open.length ? open : here) !== g) return null;
  const staged = (id: string) => w.agents[id] && { ...w.agents[id], limited: limited.has(threadKey(hostId, id)) };
  return stageOf({
    builder: (g.builder && staged(g.builder)) || null,
    reviewers: g.reviewers.map(staged).filter((a) => !!a),
    pr: prOf(hostId, g.worktree),
    cleared: !open.includes(g),
  });
}

/** A stage in a line: "In review · a reviewer is reading it". */
export const stageLine = (s: StageNow): string => [STAGE_LABEL[s.stage], s.words].filter(Boolean).join(" · ");

export interface HostWorld {
  hostId: string;
  world: ThreadWorld;
}

type GroupsOf = (hostId: string) => ReadonlyMap<string, WorkGroup>;

/** What to say of an item on a row that shows `shown`. */
function said(m: HostWorld, groups: ReadonlyMap<string, WorkGroup>, item: WorkItem<Agent>, shown: Agent, prOf: PrOf, limited?: ReadonlySet<string>): OfItem {
  return { stage: hostStage(m.hostId, m.world, groups, item.group, prOf, limited), fromReview: item.lead.id !== shown.id && item.group.reviewers.includes(shown.id), members: item.threads, lead: item.lead, shown };
}

/** Rows with each piece of work once, where its first thread stood. */
export function foldRows<T extends HostThread>(rows: readonly T[], machines: readonly HostWorld[], groupsOf: GroupsOf, prOf: PrOf, limited?: ReadonlySet<string>): (T & { item: OfItem })[] {
  const at = new Map(rows.map((r, i) => [r.key, i]));
  return machines
    .flatMap((m) => {
      const mine = rows.filter((r) => r.hostId === m.hostId);
      const groups = groupsOf(m.hostId);
      return itemsOf(mine.map((r) => r.agent), groups).map((item) => {
        const agent = asOne(item);
        const of = (id: string) => mine.find((r) => r.agent.id === id)!;
        const first = Math.min(...item.threads.map((t) => at.get(of(t.id).key)!));
        return { first, row: { ...of(agent.id), agent, item: said(m, groups, item, item.speaks, prOf, limited) } };
      });
    })
    .sort((a, b) => a.first - b.first)
    .map((x) => x.row);
}

/** Which of a piece of work's tasks the one row is: what waits on you first,
 *  then what stopped and won't go on by itself, then what's at work. */
const LOUD: Why[] = ["decide", "prompt", "limit", "ended", "working", "starting", "cut off", "unread", "done", "not started", "archived"];

/** Tasks with each piece of work once. What's archived gives way to what's
 *  still open. */
export function foldTasks(tasks: readonly Task[], machines: readonly HostWorld[], groupsOf: GroupsOf, prOf: PrOf, limited?: ReadonlySet<string>): (Task & { item: OfItem })[] {
  return machines.flatMap((m) => {
    const mine = tasks.filter((t) => t.hostId === m.hostId);
    const open = mine.filter((t) => !t.agent.archived);
    const groups = groupsOf(m.hostId);
    const shown = new Set(open.map((t) => groups.get(t.agent.id)?.key));
    const list = [...open, ...mine.filter((t) => t.agent.archived && !shown.has(groups.get(t.agent.id)?.key))];
    return itemsOf(list.map((t) => t.agent), groups).map((item) => {
      const of = item.threads.map((a) => mine.find((t) => t.agent.id === a.id)!);
      // An ended review you've read is over, not stopped: its builder speaks.
      const weigh = (t: Task) => (t.why === "ended" && !t.agent.unseen && t.agent.id !== item.lead.id ? LOUD.length : LOUD.indexOf(t.why));
      const loud = [...of].sort((a, b) => weigh(a) - weigh(b))[0];
      const lead = of.find((t) => t.agent.id === item.lead.id)!;
      // A tap opens what asks; a review only at work, or read, opens the builder.
      const opens = weigh(loud) <= LOUD.indexOf("ended") || (loud.why === "unread" && !lead.agent.unseen) ? loud : lead;
      const agent = { ...loud.agent, id: opens.agent.id, worktree_id: opens.agent.worktree_id, name: item.lead.name, unseen: item.threads.some((t) => t.unseen) };
      return { ...loud, key: opens.key, worktree: opens.worktree, project: opens.project, agent, item: said(m, groups, item, loud.agent, prOf, limited) };
    });
  });
}
