// The project's work on its lead's desk (S149), straight from the app's
// state: each branch by where it is (stages.ts), and a thread in the main
// checkout while it works or waits on you, then what's stalled and left over
// (DeskLeft.tsx). Nothing here comes from the lead.
import { useMemo } from "react";
import { useAutoclean } from "../nebula/autocleanNote";
import { workOf, type Lane, type Work } from "../nebula/deskWork";
import { prTone, prWord, type StageCard } from "../nebula/stages";
import { relativeTime } from "../nebula/status";
import { setState, useAppState, type State } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { itemOf } from "../nebula/itemsNow";
import type { LeftRow } from "../nebula/deskLeft";
import { LeftOne, useLeftConfirm } from "./DeskLeft";
import { selectAgent } from "./selectAgent";
import { Group } from "./Group";
import { ItemLine, ReviewOpen, speaksUp } from "./StageLine";
import { AgentDot } from "./StatusDot";
import { AgentIcon } from "./AgentIcon";

/** The lanes that need you, the first to look at first, and what each says. */
const NEEDS: { id: Lane; why: string; tone: string }[] = [
  { id: "needs", why: "Waiting on you", tone: "" },
  { id: "failed", why: "Stopped with an error", tone: "bad" },
  { id: "ready", why: "Ready to merge", tone: "" },
  { id: "unread", why: "Finished, not read yet", tone: "" },
];

/** A project's work now. `projectId` is as the list shows it, so another
 *  machine's copy of the project is in with this one's. */
export function useDeskWork(projectId: string): Work {
  const state = useAppState();
  const now = state.minute * 60_000 || Date.now();
  // Why a merged one stays comes from its machine, outside the app's state.
  const kept = useAutoclean();
  return useMemo(() => workOf(state, projectId, now), [state, projectId, now, kept]);
}

/** A branch or a PR a question names, as it is now. */
export function cardAbout(cards: readonly StageCard[], about: string): StageCard | undefined {
  const pr = /^#(\d+)$/.exec(about.trim())?.[1];
  return cards.find((c) => (pr ? c.pr?.number === Number(pr) : c.branch === about.trim()));
}

export const openCard = (c: StageCard, agents: State["agents"]) => {
  const agent = c.opens ? agents[c.opens.id] : undefined;
  if (agent) selectAgent(agent);
  else setState({ view: "sessions", selectedProject: c.project });
};

type Row = Work["rows"][number];

/** What needs you first and larger, then what's working, then a quiet line
 *  each for what landed and what's left over. */
export function DeskWork({ projectId, work, lead }: { projectId: string; work: Work; lead: Agent }) {
  const state = useAppState();
  const { agents, machineOf } = state;
  const { confirm, dialog } = useLeftConfirm();
  const stalled = work.left.filter((r) => r.lane === "stalled");
  const left = work.left.filter((r) => r.lane === "left");
  const inLane = (...lanes: Lane[]) => work.rows.filter((r) => lanes.includes(r.lane));
  const needs: (Row | LeftRow)[] = [...inLane("needs", "failed"), ...stalled, ...inLane("ready", "unread")];
  const working = inLane("working", "review");
  const landed = inLane("merged");
  const leftOne = (r: LeftRow) => <LeftOne key={`${r.key}.${r.at}`} row={r} lead={lead} confirm={confirm} />;
  const one = (r: Row) => {
    const item = r.agent && agents[r.agent.id] ? itemOf(state, agents[r.agent.id]) : null;
    const staged = item && speaksUp(state, item);
    const why = NEEDS.find((n) => n.id === r.lane);
    const pr = r.card?.pr;
    const more = staged ? (
      <ItemLine item={item} plain={null} />
    ) : pr ? (
      <span className={`desk-pr tone-${prTone(pr)}`}>
        #{pr.number} {prWord(pr)}
      </span>
    ) : (
      !why && r.branch && <span className="desk-row-branch">{r.branch}</span>
    );
    return (
      <div key={r.key} className="has-review" data-lane={`w:${r.key}`}>
        <button type="button" className="desk-row" onClick={() => (r.agent ? selectAgent(r.agent) : r.card && openCard(r.card, agents))} title={`Open ${r.title}${r.branch ? `, on ${r.branch}` : ""}`}>
          {r.agent ? <AgentDot agent={r.agent} plate={<AgentIcon agent={r.agent} size={20} />} /> : <span className="desk-row-gap" aria-hidden />}
          <span className="desk-row-name">{r.title}</span>
          <span className="desk-row-age">{r.at ? relativeTime(r.at) : ""}</span>
          <span className="desk-row-sub">
            {why && <span className={why.tone && `tone-${why.tone}`}>{why.why}</span>}
            {why && more && " · "}
            {more}
            {r.agent && machineOf[r.agent.id] && <span> · {machineOf[r.agent.id]}</span>}
          </span>
        </button>
        {item && <ReviewOpen item={item} />}
      </div>
    );
  };
  return (
    <div className="desk-work">
      {needs.length > 0 && (
        <Group id={`desk.${projectId}.needsyou`} title="Needs you" items={needs} limit={6} className="desk-lane is-needs">
          {(shown) => shown.map((r) => ("does" in r ? leftOne(r) : one(r)))}
        </Group>
      )}
      {working.length > 0 && (
        <Group id={`desk.${projectId}.working`} title={working.some((r) => r.lane === "working") ? "Working" : "In review"} items={working} limit={6} className="desk-lane">
          {(shown) => shown.map(one)}
        </Group>
      )}
      {!work.rows.length && !work.left.length && <p className="desk-none" data-lane="none">No work under way. Ask the lead for some, or start a task with ⌘N.</p>}
      {landed.length > 0 && (
        <Group id={`desk.${projectId}.landed`} title="Landed today" items={landed} limit={6} folded className="desk-lane is-line">
          {(shown) => shown.map(one)}
        </Group>
      )}
      {left.length > 0 && (
        <Group id={`desk.${projectId}.leftover`} title="Left over" hint="Worktrees nobody is working in" items={left} limit={4} folded className="desk-lane is-line">
          {(shown) => shown.map(leftOne)}
        </Group>
      )}
      {work.quiet > 0 && (
        <button type="button" className="link-btn desk-quiet" data-lane="quiet" onClick={() => setState({ view: "stages", stagePage: "branches" })} title="Branches with nobody working on them. Opens the stages board.">
          {work.quiet} quiet {work.quiet === 1 ? "branch" : "branches"}
        </button>
      )}
      {dialog}
    </div>
  );
}
