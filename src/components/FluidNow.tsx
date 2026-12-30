// Over Fluid's board: what needs you in any project, or what finished lately,
// one card each. The board is one project's; this is how you hear from the rest.
import { useState } from "react";
import { isChats } from "../nebula/chats";
import type { Waiting } from "../nebula/decisions";
import { openThread } from "../nebula/miniBoardBridge";
import { relativeTime } from "../nebula/status";
import { projectOfWorktree, setState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { useAskedLine } from "./askedLine";
import { FluidArt } from "./FluidArt";
import { openFluidThread } from "./FluidBoard";
import { openFrom } from "./fluidMotion";
import { useHomeNeeds } from "./HomeBelow";
import { LeadAvatar } from "./LeadAvatar";
import { leadClick } from "./leadClick";
import { StateWord } from "./StateWord";

/** More than this is a list, which the Inbox has. */
const CARDS = 12;

export function FluidNow() {
  const { waiting, asking, asks, needs, activity } = useHomeNeeds();
  const [tab, setTab] = useState<"needs" | "finished">("needs");
  const { finished } = activity;
  // As Decisions counts them.
  const count = waiting?.length ?? needs.length;
  const onFinished = tab === "finished" && finished.length > 0;
  return (
    <section className="fluid-now" aria-label="Across your projects">
      <div className="fluid-now-head">
        <button type="button" className="is-needs" aria-pressed={!onFinished} onClick={() => setTab("needs")}>
          Needs you{count > 0 && <b>{count}</b>}
        </button>
        {finished.length > 0 && (
          <button type="button" aria-pressed={onFinished} onClick={() => setTab("finished")} title="In the last 7 days">
            Finished<b>{finished.length}</b>
          </button>
        )}
        {!onFinished && count > 0 && (
          <button type="button" className="fluid-now-all" onClick={() => setState({ view: "inbox" })}>
            Open Inbox
          </button>
        )}
      </div>
      <div className="fluid-now-cards" key={onFinished ? "finished" : "needs"}>
        {onFinished ? (
          finished.slice(0, CARDS).map((a) => <Card key={a.id} agent={a} />)
        ) : (
          <>
            {asking.map(({ lead, names }) => (
              <button key={lead.agentId} type="button" className="fluid-now-card" onClick={(e) => leadClick(e, lead.agentId)} title={`Open ${lead.title}'s desk`}>
                <LeadAvatar pet={lead.pet} size={26} />
                <span>
                  <strong>{lead.title}</strong>
                  <small>{names.join(", ")}</small>
                </span>
              </button>
            ))}
            {needs.slice(0, CARDS).map((a) => {
              const w = asks.get(a.id);
              return w ? <Asking key={a.id} waiting={w} /> : <Card key={a.id} agent={a} />;
            })}
            {!asking.length && !needs.length && <p>{waiting ? "No decisions waiting." : "Checking for decisions…"}</p>}
          </>
        )}
      </div>
    </section>
  );
}

function Asking({ waiting }: { waiting: Waiting }) {
  return <Card agent={waiting.agent} says={useAskedLine(waiting)} />;
}

function Card({ agent, says }: { agent: Agent; says?: string }) {
  const project = projectOfWorktree(useAppState(), agent.worktree_id);
  const open = () => (isChats(project) ? openThread(agent.id) : openFluidThread(agent));
  return (
    <button type="button" className="fluid-now-card" title={says || agent.name} onClick={(e) => openFrom(e.currentTarget, "now", agent.id, open)}>
      <FluidArt name={agent.name} />
      <span>
        <strong>{agent.name}</strong>
        <small>
          {project && !isChats(project) && `${project.name} · `}
          {says || <><StateWord agent={agent} /> {relativeTime(agent.status_changed_at)}</>}
        </small>
      </span>
    </button>
  );
}
