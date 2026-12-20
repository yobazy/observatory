// The project's work on its lead's desk (S149), straight from the app's
// state: each branch by where it is (stages.ts), and a thread in the main
// checkout while it works or waits on you, then what's stalled and left over
// (DeskLeft.tsx). Nothing here comes from the lead.
import { useMemo } from "react";
import { leftRows, type LeftRow } from "../nebula/deskLeft";
import { reachable } from "../nebula/stallNews";
import { prTone, prWord, type Stage, type StageCard } from "../nebula/stages";
import { cardsOf } from "../nebula/stagesNow";
import { relativeTime } from "../nebula/status";
import { listedProject, setState, threadAgents, useAppState, type State } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { DeskLeft } from "./DeskLeft";
import { selectAgent } from "./selectAgent";
import { Group } from "./Group";
import { AgentDot } from "./StatusDot";
import { ThreadPlate } from "./Plate";

type Lane = Exclude<Stage, "quiet"> | "failed" | "unread";
interface Row {
  key: string;
  lane: Lane;
  title: string;
  branch: string | null;
  agent: Agent | undefined;
  card: StageCard | null;
  at: number;
}

const LANES: { id: Lane; label: string }[] = [
  { id: "needs", label: "Waiting on you" },
  { id: "failed", label: "Stopped with an error" },
  { id: "unread", label: "Finished, not read yet" },
  { id: "working", label: "Working" },
  { id: "review", label: "In review" },
  { id: "ready", label: "Ready to merge" },
  { id: "merged", label: "Landed today" },
];
const DAY = 24 * 60 * 60_000;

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

/** A project's work now. `projectId` is as the list shows it, so another
 *  machine's copy of the project is in with this one's. */
export function useDeskWork(projectId: string): Work {
  const state = useAppState();
  const now = state.minute * 60_000 || Date.now();
  return useMemo(() => workOf(state, projectId, now), [state, projectId, now]);
}

function workOf(s: State, projectId: string, now: number): Work {
  const cards = cardsOf(s, now).filter((c) => c.project === projectId);
  const rows: Row[] = cards.flatMap((card) => {
    // Under way with nobody on it counts as quiet.
    if (card.stage === "quiet" || (card.idle && !card.pr) || (card.stage === "merged" && now - card.since > DAY)) return [];
    const agent = card.thread ? s.agents[card.thread.id] : undefined;
    const lane = card.stage === "needs" && card.thread?.status === "finished" ? "unread" : card.stage;
    return [{ key: card.worktree, lane, title: agent?.name ?? card.branch, branch: agent ? card.branch : null, agent, card, at: card.since }];
  });
  for (const a of threadAgents(s)) {
    const wt = s.worktrees[a.worktree_id];
    if (!wt || a.archived || listedProject(s, wt.project_id) !== projectId) continue;
    if (a.status === "terminated" && now - a.status_changed_at < DAY) {
      rows.push({ key: a.id, lane: "failed", title: a.name, branch: wt.branch, agent: a, card: null, at: a.status_changed_at });
      continue;
    }
    if (!wt.is_main) continue;
    const lane = a.status === "needs_feedback" ? "needs" : a.status === "running" ? "working" : null;
    if (lane) rows.push({ key: a.id, lane, title: a.name, branch: wt.branch, agent: a, card: null, at: a.status_changed_at });
  }
  const trees = Object.values(s.worktrees).filter((w) => listedProject(s, w.project_id) === projectId);
  // A merged one gives way to Left over once the app's own clean up has had
  // its turn, and a branch whose thread was cut off to Stalled.
  const inHand = rows.filter((r) => r.lane !== "merged").map((r) => (r.card ? r.card.worktree : r.agent!.worktree_id));
  const left = leftRows({ worktrees: trees, threads: threadAgents(s), git: s.git, prs: s.prs, shown: new Set(inHand), reachable: (id) => reachable(s, id), now });
  const taken = new Set(left.map((l) => l.worktree));
  const kept = rows.filter((r) => !r.card || !taken.has(r.card.worktree) || r.lane === "needs" || r.lane === "unread" || r.lane === "working");
  rows.splice(0, rows.length, ...kept);
  rows.sort((a, b) => b.at - a.at);
  const n = (lane: Lane) => rows.filter((r) => r.lane === lane).length;
  const failing = rows.filter((r) => r.card?.pr?.state === "open" && r.card.pr.checks === "failing").length;
  const facts: Work["facts"] = [];
  if (n("working")) facts.push({ text: `${n("working")} working`, tone: "" });
  if (n("failed")) facts.push({ text: `${n("failed")} stopped with an error`, tone: "bad" });
  const stalled = left.filter((l) => l.lane === "stalled").length;
  if (stalled) facts.push({ text: `${stalled} stalled`, tone: "wait" });
  if (failing) facts.push({ text: `${failing} failing ${failing === 1 ? "check" : "checks"}`, tone: "bad" });
  if (n("ready")) facts.push({ text: `${n("ready")} ready to merge`, tone: "" });
  if (n("needs")) facts.push({ text: `${n("needs")} ${n("needs") === 1 ? "thread waits" : "threads wait"} on you`, tone: "wait" });
  if (left.length > stalled) facts.push({ text: `${left.length - stalled} left over`, tone: "" });
  return { rows, cards, left, quiet: cards.filter((c) => !taken.has(c.worktree) && (c.stage === "quiet" || (c.idle && !c.pr))).length, facts };
}

/** A branch or a PR a question names, as it is now. */
export function cardAbout(cards: readonly StageCard[], about: string): StageCard | undefined {
  const pr = /^#(\d+)$/.exec(about.trim())?.[1];
  return cards.find((c) => (pr ? c.pr?.number === Number(pr) : c.branch === about.trim()));
}

export const openCard = (c: StageCard, agents: State["agents"]) => {
  const agent = c.thread ? agents[c.thread.id] : undefined;
  if (agent) selectAgent(agent);
  else setState({ view: "sessions", selectedProject: c.project });
};

export function DeskWork({ projectId, work, lead }: { projectId: string; work: Work; lead: Agent }) {
  const { agents, machineOf } = useAppState();
  return (
    <div className="desk-work">
      <DeskLeft projectId={projectId} lead={lead} rows={work.left} lane="stalled" />
      {LANES.map(({ id, label }) => {
        const rows = work.rows.filter((r) => r.lane === id);
        if (!rows.length) return null;
        return (
          <Group key={id} id={`desk.${projectId}.${id}`} title={label} items={rows} limit={6} className={`desk-lane is-${id}`}>
            {(shown) =>
              shown.map((r) => (
                <button key={r.key} type="button" className="desk-row" onClick={() => (r.agent ? selectAgent(r.agent) : r.card && openCard(r.card, agents))} title={`Open ${r.title}`}>
                  {r.agent ? <AgentDot agent={r.agent} plate={<ThreadPlate agent={r.agent} size={20} />} /> : <span className="desk-row-gap" aria-hidden />}
                  <span className="desk-row-name">{r.title}</span>
                  <span className="desk-row-age">{r.at ? relativeTime(r.at) : ""}</span>
                  <span className="desk-row-sub">
                    {r.card?.pr ? (
                      <span className={`desk-pr tone-${prTone(r.card.pr)}`}>
                        #{r.card.pr.number} {prWord(r.card.pr)}
                      </span>
                    ) : (
                      r.branch && <span className="desk-row-branch">{r.branch}</span>
                    )}
                    {r.agent && machineOf[r.agent.id] && <span> · {machineOf[r.agent.id]}</span>}
                  </span>
                </button>
              ))
            }
          </Group>
        );
      })}
      {!work.rows.length && !work.left.length && <p className="desk-none">No work under way. Ask the lead for some, or start a task with ⌘N.</p>}
      <DeskLeft projectId={projectId} lead={lead} rows={work.left} lane="left" />
      {work.quiet > 0 && (
        <button type="button" className="link-btn desk-quiet" onClick={() => setState({ view: "stages" })} title="Branches with nobody working on them. Opens the stages board.">
          {work.quiet} quiet {work.quiet === 1 ? "branch" : "branches"}
        </button>
      )}
    </div>
  );
}
