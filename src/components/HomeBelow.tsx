// Under Home's box: what needs you, what's running and what finished lately.
// Fluid's Home shows the same needs over its board (FluidNow.tsx).
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Waiting } from "../nebula/decisions";
import { itemsHolding, oneEach, useItemFacts, type Item } from "../nebula/itemsNow";
import { useWaitingNow } from "../nebula/laterStore";
import { openThread } from "../nebula/miniBoardBridge";
import { setState, useAppState, waitingAgents } from "../nebula/store";
import { useAskedLine } from "./askedLine";
import { Continuity } from "./Continuity";
import { HomeHistory, useHomeActivity } from "./HomeActivity";
import { HomeProjects, RecentWorkspaces } from "./HomeWorkspaces";
import { LeadAskRow, useLeadsAsking } from "./LeadAsksRow";
import { SideThreadRow } from "./SideThreadRow";

/** Rows under the box: what needs you, and the threads you had open last. */
const NEEDS = 5;
/** Of those, leads asking you: they come first, and leave room for threads. */
const LEADS = 2;

/** What needs you, from every project: the leads asking and the threads, with
 *  the question each asks. Before Decisions has been read, those at a prompt;
 *  then all it lists: prompts, and the questions replies ask. */
export function useHomeNeeds() {
  const state = useAppState();
  useItemFacts();
  const { now: waiting, off } = useWaitingNow();
  const putOff = new Set(off.filter((w) => w.lead).map((w) => w.agent.id));
  const asking = useLeadsAsking().filter((l) => !putOff.has(l.lead.agentId));
  // The leads among them come first, as rows of their own.
  const threads = waiting?.filter((w) => !w.lead);
  const asks = new Map((threads ?? []).map((w) => [w.agent.id, w]));
  const needs = oneEach(state, threads?.map((w) => w.agent) ?? waitingAgents(state));
  const activity = useHomeActivity(new Set([...needs.map((a) => a.id), ...asks.keys(), ...off.map((w) => w.agent.id), ...asking.map((l) => l.lead.agentId)]));
  return { state, waiting, asking, asks, needs, activity };
}

/** A thread with a question open, with what it asks as Decisions has it. */
function AskRow({ waiting, item }: { waiting: Waiting; item: Item }) {
  return <SideThreadRow agent={waiting.agent} item={item} asks={useAskedLine(waiting)} onOpen={() => openThread(waiting.agent.id)} />;
}

/** What needs you, and the threads you had open last, a few of each. */
export function HomeBelow() {
  const { state, waiting, asking, asks, needs, activity } = useHomeNeeds();
  const [allLeads, setAllLeads] = useState(false);
  const needsList = useRef<HTMLElement>(null);
  // The button goes, so the keyboard carries on at the first lead it showed.
  const showLeads = () => {
    flushSync(() => setAllLeads(true));
    needsList.current?.querySelectorAll<HTMLElement>(".side-row")[LEADS]?.focus();
  };
  const leads = allLeads ? asking : asking.slice(0, LEADS);
  const more = asking.length - leads.length;
  const room = NEEDS - Math.min(asking.length, LEADS);
  return (
    <div className="home-below">
      <div className="home-decisions">
        {needs.length + leads.length > 0 ? (
          <section aria-labelledby="home-needs" ref={needsList}>
            <h3 id="home-needs">
              <span>Needs you</span>
              {(waiting?.length ?? needs.length) > Math.min(room, needs.length) + leads.filter((l) => l.listed).length && (
                <button type="button" className="link-btn" onClick={() => setState({ view: "inbox" })}>
                  All {waiting?.length ?? needs.length}
                </button>
              )}
            </h3>
            {leads.map((l) => (
              <LeadAskRow key={l.lead.agentId} row={l} />
            ))}
            {more > 0 && (
              <button type="button" className="link-btn home-more" onClick={showLeads}>
                {more} more {more === 1 ? "lead asks" : "leads ask"} you
              </button>
            )}
            {itemsHolding(state, needs.slice(0, room)).map(({ item, found }) => {
              const w = asks.get(found[0].id);
              return w ? <AskRow key={item.key} waiting={w} item={item} /> : <SideThreadRow key={item.key} agent={found[0]} item={item} asks="" onOpen={() => openThread(found[0].id)} />;
            })}
          </section>
        ) : (
          <section aria-labelledby="home-needs">
            <h3 id="home-needs">Needs you</h3>
            <p className="home-clear">{waiting ? "No decisions waiting." : "Checking for decisions…"}</p>
          </section>
        )}
      </div>
      <RecentWorkspaces running={activity.running} />
      <div className="home-history">
        <HomeHistory activity={activity} />
        <HomeProjects />
      </div>
      <Continuity />
    </div>
  );
}
