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
import { DeskLeft } from "./DeskLeft";
import { selectAgent } from "./selectAgent";
import { Group } from "./Group";
import { ItemLine, ReviewOpen, speaksUp } from "./StageLine";
import { AgentDot } from "./StatusDot";
import { AgentIcon } from "./AgentIcon";

const LANES: { id: Lane; label: string }[] = [
  { id: "needs", label: "Waiting on you" },
  { id: "failed", label: "Stopped with an error" },
  { id: "unread", label: "Finished, not read yet" },
  { id: "working", label: "Working" },
  { id: "review", label: "In review" },
  { id: "ready", label: "Ready to merge" },
  { id: "merged", label: "Landed today" },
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

export function DeskWork({ projectId, work, lead }: { projectId: string; work: Work; lead: Agent }) {
  const state = useAppState();
  const { agents, machineOf } = state;
  return (
    <div className="desk-work">
      <DeskLeft projectId={projectId} lead={lead} rows={work.left} lane="stalled" />
      {LANES.map(({ id, label }) => {
        const rows = work.rows.filter((r) => r.lane === id);
        if (!rows.length) return null;
        return (
          <Group key={id} id={`desk.${projectId}.${id}`} title={label} items={rows} limit={6} className={`desk-lane is-${id}`}>
            {(shown) =>
              shown.map((r) => {
                const item = r.agent && agents[r.agent.id] ? itemOf(state, agents[r.agent.id]) : null;
                const staged = item && speaksUp(state, item);
                return (
                <div key={r.key} className="has-review" data-lane={`w:${r.key}`}>
                <button type="button" className="desk-row" onClick={() => (r.agent ? selectAgent(r.agent) : r.card && openCard(r.card, agents))} title={`Open ${r.title}`}>
                  {r.agent ? <AgentDot agent={r.agent} plate={<AgentIcon agent={r.agent} size={20} />} /> : <span className="desk-row-gap" aria-hidden />}
                  <span className="desk-row-name">{r.title}</span>
                  <span className="desk-row-age">{r.at ? relativeTime(r.at) : ""}</span>
                  <span className="desk-row-sub">
                    {staged ? (
                      <ItemLine item={item} plain={null} />
                    ) : r.card?.pr ? (
                      <span className={`desk-pr tone-${prTone(r.card.pr)}`}>
                        #{r.card.pr.number} {prWord(r.card.pr)}
                      </span>
                    ) : (
                      r.branch && <span className="desk-row-branch">{r.branch}</span>
                    )}
                    {r.agent && machineOf[r.agent.id] && <span> · {machineOf[r.agent.id]}</span>}
                  </span>
                </button>
                {item && <ReviewOpen item={item} />}
                </div>
                );
              })
            }
          </Group>
        );
      })}
      {!work.rows.length && !work.left.length && <p className="desk-none" data-lane="none">No work under way. Ask the lead for some, or start a task with ⌘N.</p>}
      <DeskLeft projectId={projectId} lead={lead} rows={work.left} lane="left" />
      {work.quiet > 0 && (
        <button type="button" className="link-btn desk-quiet" data-lane="quiet" onClick={() => setState({ view: "stages", stagePage: "branches" })} title="Branches with nobody working on them. Opens the stages board.">
          {work.quiet} quiet {work.quiet === 1 ? "branch" : "branches"}
        </button>
      )}
    </div>
  );
}
