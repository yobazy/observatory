// Under the filtered projects: the threads the same words find, by name and,
// with the index on (convoIndex.ts), by what was said in them. Until you've
// answered, it offers to index your conversations here.
import { useEffect, useMemo, useState } from "react";
import { searchConvos, useIndexes } from "../nebula/convoIndex";
import { hitDate, hitThread, saidApart, type ConvoFound, type ConvoHit } from "../nebula/convoSearch";
import { itemOf, itemsHolding, useItemFacts } from "../nebula/itemsNow";
import { rank } from "../nebula/goTo";
import { activeClick, isActive, threadRowKey } from "../nebula/organize";
import { machineFilterOf, projectAgents, projectOfWorktree, threadAgents, useAppState, type State } from "../nebula/store";
import { onMachine } from "../nebula/remote";
import { sameSession, type Agent } from "../nebula/types";
import { IndexOffer } from "./ConvoIndex";
import { openThread } from "./ConvoSearch";
import { Group } from "./Group";
import { RowProject, SideThreadRow } from "./SideThreadRow";
import type { OpenMenu } from "./SessionRow";
import { MachineTag } from "./MachineTag";
import { StatusDot } from "./StatusDot";
import { selectAgent } from "./selectAgent";
import { setState } from "../nebula/store";
import { statusReason } from "../nebula/status";
import { statusLook } from "../nebula/statusShape";

const DEBOUNCE_MS = 200;
const SHOWN = 5;
/** The index can't look up less (convo_index_find.rs MIN_CHARS): the logs
 *  would be scanned instead. Names are found from two. */
const SAID_MIN = 3;
/** goTo.ts's tiers past here are scattered letters, which find too much. */
const byName = (s: State, q: string): Agent[] =>
  rank(
    q,
    threadAgents(s)
      .filter((a) => !a.archived && a.name.toLowerCase().includes(q.toLowerCase()))
      .map((agent) => ({ agent, name: agent.name, kind: "thread" as const, needsYou: agent.status === "needs_feedback", isNew: agent.unseen, machine: null, recentAt: agent.status_changed_at })),
  ).map((r) => r.agent);

interface Props {
  /** The matching projects open above, their threads listed under them. */
  open: string[];
  /** No project matches: said here, once no thread is found either. */
  noProject: boolean;
  onMenu: OpenMenu;
}

export function SidebarFound({ query, ...props }: Props & { query: string }) {
  const q = query.trim();
  // A "#tag" is the project list's own.
  if (q.length >= 2 && !q.startsWith("#")) return <Found q={q} {...props} />;
  return q && props.noProject ? <NoProject q={q} /> : null;
}

const NoProject = ({ q }: { q: string }) => <p className="found-none">No project matches “{q}”.</p>;

function Found({ q, open, noProject, onMenu }: Props & { q: string }) {
  const state = useAppState();
  const indexes = useIndexes();
  // Which indexes can answer: one finishing searches again.
  const built = Object.keys(indexes).filter((k) => indexes[k]?.on && !indexes[k]?.building);
  // This machine's key is "", so a list of just it isn't an empty one.
  const ready = JSON.stringify(built);
  const any = built.length > 0 && [...q].length >= SAID_MIN;
  const [found, setFound] = useState<{ q: string; found: ConvoFound } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!any) return setFound(null);
    let live = true;
    const timer = window.setTimeout(() => {
      searchConvos(q, {}, true).then(
        (f) => live && (setFound({ q, found: f }), setFailed(false)),
        () => live && setFailed(true),
      );
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, any, ready]);

  const filter = machineFilterOf(state);
  const here = (a: Agent) => onMachine(filter, state.machineOf[a.id] ?? null);
  useItemFacts();
  // One row per piece of work, found by its review's name too (S161).
  const names = itemsHolding(state, useMemo(() => byName(state, q).filter(here), [state.agents, state.worktrees, filter, q]));
  // Each thread once, at its best match; the ones Observatory doesn't run are ⌘K's.
  const said = useMemo(() => {
    const seen = new Set<string>();
    const out: { agent: Agent; hit: ConvoHit }[] = [];
    for (const hit of found?.found.hits ?? []) {
      const agent = hitThread(Object.values(state.agents), hit);
      if (!agent || seen.has(agent.id) || !here(agent)) continue;
      seen.add(agent.id);
      out.push({ agent, hit });
    }
    return out;
  }, [found, state.agents, filter]);
  // A thread with a row already isn't listed again as if it were another.
  const named = new Set(names.flatMap(({ item }) => item.threads.map((t) => t.id)));
  const above = new Set(open.flatMap((id) => projectAgents(state, id).map((a) => a.id)));
  const rest = saidApart(said, named, above);
  // Not while what was said is still being looked for.
  const looked = !any || failed || found?.q === q;

  return (
    <div className="found">
      {noProject && looked && !names.length && !said.length && <NoProject q={q} />}
      {names.length > 0 && (
        <Group id="sidebar.found.names" title="Threads" items={names} limit={SHOWN}>
          {(rows) => (
            <div className="found-list">
              {rows.map(({ item, found: by }) => (
                // Found only by a review's name, it opens that review.
                <SideThreadRow key={item.key} agent={item.lead} item={item} onOpen={() => (setState({ view: "sessions" }), selectAgent(by.includes(item.lead) ? item.opens : by[0]))} onMenu={onMenu} />
              ))}
            </div>
          )}
        </Group>
      )}
      {rest.length > 0 && (
        <Group id="sidebar.found.said" title="Said in threads" items={rest} limit={SHOWN} hint="Threads where you or the agent said this, newest first, the ones listed above last. ⌘K, then ?, searches every conversation.">
          {(rows) => (
            <div className="found-list">
              {rows.map(({ agent, hit, shown }) => (
                <SaidRow key={agent.id} agent={agent} hit={hit} inProject={shown} onMenu={onMenu} />
              ))}
            </div>
          )}
        </Group>
      )}
      {failed && <p className="found-none">Couldn't search what was said. Type again to retry.</p>}
      {!failed && any && found?.q === q && !said.length && <p className="found-none">No thread said “{q}”.</p>}
      <IndexOffer />
    </div>
  );
}

function SaidRow({ agent, hit, inProject, onMenu }: { agent: Agent; hit: ConvoHit; inProject: boolean; onMenu: OpenMenu }) {
  const state = useAppState();
  const project = inProject ? undefined : projectOfWorktree(state, agent.worktree_id);
  const { lead } = itemOf(state, agent);
  const selected = sameSession(state.selectedSession, { Agent: agent.id });
  const active = isActive(state, agent);
  return (
    <button
      className={`side-row found-said${selected ? " is-selected" : ""}${active ? " is-active-thread" : ""}`}
      data-agent={agent.id}
      aria-current={selected ? "true" : undefined}
      aria-keyshortcuts={agent.archived ? "F" : "F A P"}
      onClick={(e) => activeClick(e, agent) || openThread(agent, hit.matched, hit.at)}
      onContextMenu={(e) => onMenu(e, { Agent: agent })}
      onKeyDown={(e) => void threadRowKey(e, agent)}
    >
      <span className="side-row-name">
        <StatusDot look={statusLook(agent, statusReason(agent))} /> {lead.name}
        {lead.id !== agent.id && <span className="found-review">, its review</span>}
        <MachineTag id={agent.id} />
      </span>
      <span className="side-row-age">{hitDate(hit.at)}</span>
      {project && <RowProject project={project} />}
      <span className="found-line">
        {hit.before}
        <mark>{hit.matched}</mark>
        {hit.after}
      </span>
      {active && <span className="sr-only">, marked active</span>}
    </button>
  );
}
