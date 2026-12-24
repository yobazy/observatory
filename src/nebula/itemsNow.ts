// Work items (workItems.ts, S161) from the app's state: every list and count
// asks here which threads are one piece of work, and where it stands
// (workStage.ts). The grouping is worked out once per change to what it goes
// by, not once per row.
import { cleanedUp, useAutoclean } from "./autocleanNote";
import { useEffect, useMemo, useState } from "react";
import { send } from "./client";
import { asksNow, useWaiting } from "./decisions";
import { lineageRecord, startedForYou } from "./lineage";
import { getState, listedProject, subscribe, threadAgents, type State } from "./store";
import type { Agent } from "./types";
import { checkVerdict, onVerdicts, verdictOf } from "./verdicts";
import { asOne, itemsOf, primaryOf, workGroups, type AskFacts, type WorkGroup, type WorkItem } from "./workItems";
import { stageOf, type StageNow } from "./workStage";

export type ItemState = Pick<State, "agents" | "worktrees" | "projects" | "machineOf" | "prs" | "prefs">;
export type Item = WorkItem<Agent>;

interface Grouped {
  of: Map<string, WorkGroup>;
  /** The item each branch's pull request is about, by worktree. */
  primary: Map<string, WorkGroup>;
}

let last: { key: unknown[]; got: Grouped } | null = null;
function grouped(s: ItemState): Grouped {
  const key = [s.agents, s.worktrees, s.projects, s.machineOf, s.prs, s.prefs.topLead, lineageRecord(), s.prefs.followUps, s.prefs.autoFollowUps];
  if (last && key.every((k, i) => k === last!.key[i])) return last.got;
  const { entries } = lineageRecord();
  const of = workGroups(threadAgents(s), {
    worktrees: s.worktrees,
    prOf: (id) => {
      const p = s.prs[id];
      return p?.kind === "found" ? p.pr.number : null;
    },
    startedBy: (id) => entries[id]?.by ?? entries[id]?.parent ?? null,
    // Flagging one yourself makes it yours too.
    byYou: (id) => startedForYou(entries[id]) || (s.prefs.followUps?.[id] !== undefined && !s.prefs.autoFollowUps?.[id]),
    listedAs: (id) => listedProject(s, id),
  });
  const byTree = new Map<string, WorkGroup[]>();
  for (const g of new Set(of.values())) byTree.set(g.worktree, [...(byTree.get(g.worktree) ?? []), g]);
  const primary = new Map<string, WorkGroup>();
  for (const [id, gs] of byTree) {
    // What's been put away gives way to what's still open there.
    const open = gs.filter((g) => members(g).some((m) => s.agents[m] && !s.agents[m].archived));
    const p = s.worktrees[id] && !s.worktrees[id].is_main ? primaryOf(id, open.length ? open : gs) : null;
    if (p) primary.set(id, p);
  }
  last = { key, got: { of, primary } };
  return last.got;
}

const members = (g: WorkGroup) => (g.builder ? [g.builder, ...g.reviewers] : g.reviewers);

export const groupsNow = (s: ItemState): ReadonlyMap<string, WorkGroup> => grouped(s).of;

/** Whether a thread is a review that finished for another agent: that agent
 *  reads it, so it's no news to you. Stuck on a prompt or an error, it is. */
export const answersAgent = (s: ItemState, a: Agent): boolean => a.status === "finished" && !!grouped(s).of.get(a.id)?.forAgents?.has(a.id);

/** What a thread asks, by its last reply (askOf). */
export const ASK_FACTS: AskFacts = {
  asks: (id) => {
    const a = getState().agents[id];
    return !!a && asksNow(a) === true;
  },
  open: (id) => {
    const a = getState().agents[id];
    const tone = a && verdictOf(a)?.tone;
    return tone === "wait" || tone === "bad";
  },
  settled: (id) => {
    const a = getState().agents[id];
    return !!a && verdictOf(a)?.tone === "done" && asksNow(a) !== true;
  },
};

/** `list` as items, each where its first thread stood, holding only the
 *  threads in `list`. */
export const itemsIn = (s: ItemState, list: readonly Agent[]): Item[] => itemsOf(list, grouped(s).of, ASK_FACTS);

/** `list` with each item as one thread (asOne): what a count or a row of
 *  dots is of. */
export const oneEach = (s: ItemState, list: readonly Agent[]): Agent[] => itemsIn(s, list).map(asOne);

/** The whole item a thread is in: its open threads, or, for one put away, all of them. */
export function itemOf(s: ItemState, a: Agent): Item {
  const g = grouped(s).of.get(a.id);
  const all = g ? members(g).map((id) => s.agents[id]).filter((t): t is Agent => !!t) : [a];
  const shown = a.archived ? all : all.filter((t) => !t.archived);
  return itemsIn(s, shown.length ? shown : [a])[0];
}

/** The items `found` threads are in, whole: for a search, which can match a
 *  review by its own name. */
export function itemsHolding(s: ItemState, found: readonly Agent[]): { item: Item; found: Agent[] }[] {
  const out = new Map<string, { item: Item; found: Agent[] }>();
  for (const a of found) {
    const item = itemOf(s, a);
    const key = `${item.key} ${a.archived}`;
    const got = out.get(key);
    if (got) got.found.push(a);
    else out.set(key, { item, found: [a] });
  }
  return [...out.values()];
}

/** Whether a thread is one of an item's reviewers. */
export const reviewsIn = (item: Item, a: Agent): boolean => item.group.reviewers.includes(a.id);

/** Where an item stands, or null when there's nothing sure to say, or its
 *  branch's pull request is about another item. */
export function stageIn(s: ItemState & Pick<State, "git">, item: Pick<Item, "group">): StageNow | null {
  const g = item.group;
  if (grouped(s).primary.get(g.worktree) !== g) return null;
  const all = members(g).map((id) => s.agents[id]).filter((t): t is Agent => !!t);
  const p = s.prs[g.worktree];
  const git = s.git[g.worktree];
  const known = git && !("error" in git) ? git : null;
  return stageOf({
    builder: (g.builder && s.agents[g.builder]) || null,
    reviewers: g.reviewers.map((id) => s.agents[id]).filter((t): t is Agent => !!t),
    pr: p?.kind === "found" ? p.pr : p?.kind === "none" ? null : undefined,
    dirty: !!known && known.staged + known.unstaged + known.untracked + known.conflicted > 0,
    ahead: !!known && (known.baseAhead ?? 0) > 0,
    committedAt: known?.lastCommit ? known.lastCommit.time * 1000 : undefined,
    cleared: cleanedUp(g.worktree) || all.every((t) => t.archived) || (!!git && "error" in git && !!git.missing),
  });
}

/** Re-render when a reply's verdict or open question is read, or a machine
 *  cleans up: each can change what an item says. */
export function useItemFacts(): number {
  useWaiting();
  useAutoclean();
  const [n, bump] = useState(0);
  useEffect(() => onVerdicts(() => bump((v) => v + 1)), []);
  return n;
}

/** The items of `list`, kept up to date. */
export function useItems(s: ItemState, list: readonly Agent[]): Item[] {
  const facts = useItemFacts();
  const waiting = useWaiting();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => itemsIn(s, list), [s.agents, s.worktrees, s.projects, s.machineOf, s.prs, s.prefs.topLead, s.prefs.followUps, s.prefs.autoFollowUps, list, facts, waiting]);
}

/** Mount once. Reads the verdict of each review you haven't read, and marks
 *  one that said it's safe to close as read when you open the work it was
 *  of: it left nothing for you. */
export function useItemReviews() {
  useEffect(() => {
    let agents: unknown = null;
    let opened: unknown = null;
    const sent = new Set<string>();
    const look = () => {
      const s = getState();
      const sel = s.selectedSession && "Agent" in s.selectedSession ? s.selectedSession.Agent : null;
      if (s.agents !== agents)
        for (const g of new Set(grouped(s).of.values()))
          for (const id of g.reviewers) if (s.agents[id]?.unseen) checkVerdict(s.agents[id]);
      const moved = s.agents !== agents || sel !== opened;
      agents = s.agents;
      opened = sel;
      const g = moved && sel ? grouped(s).of.get(sel) : undefined;
      if (!g || g.builder !== sel) return;
      for (const id of g.reviewers) {
        const a = s.agents[id];
        const key = `${id}:${a?.status_changed_at}`;
        if (!a?.unseen || a.archived || a.status !== "finished" || sent.has(key) || verdictOf(a)?.tone !== "done" || asksNow(a)) continue;
        sent.add(key);
        void send("MarkAgentSeen", { id }).catch(() => sent.delete(key));
      }
    };
    look();
    const off = [subscribe(look), onVerdicts(() => ((opened = null), look()))];
    return () => off.forEach((f) => f());
  }, []);
}
