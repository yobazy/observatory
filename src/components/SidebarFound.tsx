// The sidebar filter's search: every project the words name, then those
// holding a thread they find, by its name or, with the index on
// (convoIndex.ts), by what was said in it, each with those threads under it
// (projectSearch.ts). Until you've answered, it offers to index your
// conversations.
import { useEffect, useMemo, useState } from "react";
import { searchConvos, useIndexes } from "../nebula/convoIndex";
import { useWaiting } from "../nebula/decisions";
import { hitDate, type ConvoFound, type ConvoHit } from "../nebula/convoSearch";
import { itemOf, itemsHolding, useItemFacts, type Item } from "../nebula/itemsNow";
import { rank } from "../nebula/goTo";
import { activeClick, isActive, threadRowKey } from "../nebula/organize";
import { firstFound, isWords, placeFound, projectsNamed, stillSays } from "../nebula/projectSearch";
import { foldAllInSearch, isOpen as isOpenNow, useSidebarPrefs } from "../nebula/sidebarLayout";
import { daemonName, machineFilterOf, projectAgents, projectOfWorktree, projectTwins, threadAgents, threadListedUnder, useAppState, type State } from "../nebula/store";
import { onMachine } from "../nebula/remote";
import { sameSession, type Agent, type Project } from "../nebula/types";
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
/** Threads under each project, and projects by name and then by thread,
 *  before "Show N more". */
const SHOWN = 5;
const NAMED = 20;
const HOLDING = 10;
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

/** A thread the words found: a piece of work by name, or one by what was said. */
type FoundRow = { key: string; agent: Agent; item: Item; by: Agent[] } | { key: string; agent: Agent; hit: ConvoHit };

const NONE: FoundRow[] = [];

/** The filter's search: which projects show, each with the threads found in
 *  it, and which are open, which lasts as long as the search. `tagged` is
 *  what a "#tag" finds, in place of all that. */
export function useSidebarSearch(query: string, listed: Project[], hidden: Project[], tagged: Project[]) {
  const state = useAppState();
  const side = useSidebarPrefs();
  const q = query.trim();
  const words = isWords(query);
  const { names, said, looked, nothingSaid, failed } = useFoundThreads(words && q.length >= 2 ? q : "");

  // Hidden projects are searched too, each after the others that match as well.
  const all = useMemo(() => [...listed, ...hidden], [listed, hidden]);
  const named = useMemo(() => {
    if (!words) return tagged;
    const twins = new Map<string, Project[]>();
    for (const [there, here] of projectTwins(state)) if (state.projects[there]) twins.set(here, [...(twins.get(here) ?? []), state.projects[there]]);
    const namesOf = (p: Project) => [p, ...(twins.get(p.id) ?? [])].flatMap((x) => [x.name, daemonName(x)]);
    return projectsNamed(all, q, state.prefs, namesOf);
  }, [words, q, tagged, all, state.projects, state.machineOf, state.prefs]);
  const placed = useMemo(() => {
    const rows: FoundRow[] = [
      ...names.map(({ item, found }) => ({ key: item.key, agent: item.lead, item, by: found })),
      ...said.map(({ agent, hit }) => ({ key: agent.id, agent, hit })),
    ];
    return placeFound(all, named, rows, (r) => threadListedUnder(state, r.agent));
  }, [all, named, names, said, state.worktrees, state.projects, state.machineOf]);
  const projects = useMemo(() => (words ? [...named, ...placed.holding] : named), [words, named, placed]);

  const [opens, setOpens] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!q) setOpens({});
  }, [!q]);
  const setOpen = (ps: Project[], to: boolean) => setOpens((o) => ({ ...o, ...Object.fromEntries(ps.map((p) => [p.id, to])) }));
  const here = !!q && side.page === "threads";
  useEffect(() => {
    if (!here) return;
    foldAllInSearch((to) => setOpen(projects, to));
    return () => foldAllInSearch(null);
  }, [here, projects]);
  // A tag's projects start as you have them; words fold every one down to what they found.
  const isOpen = (p: Project) => opens[p.id] ?? (!words && isOpenNow(side, p.id, state.selectedProject));

  return {
    q,
    words,
    projects,
    /** The two parts of `projects`, and how many of each show at first. */
    named,
    holding: placed.holding,
    limits: words ? { named: NAMED, holding: HOLDING } : { named: undefined, holding: undefined },
    /** What ↵ opens. */
    first: firstFound(named, placed),
    isOpen,
    setOpen,
    /** The threads found in a project; open, only those its own list hasn't. */
    under: (p: Project, open: boolean): FoundRow[] => {
      const rows = placed.under.get(p.id) ?? NONE;
      if (!open || !rows.length) return rows;
      const there = new Set(projectAgents(state, p.id).map((a) => a.id));
      return rows.filter((r) => !there.has(r.agent.id));
    },
    loose: placed.loose,
    none: !!q && !projects.length && !placed.loose.length && looked,
    nothingSaid,
    failed,
  };
}

/** The threads `q` finds, by name and by what was said in them; none for "". */
function useFoundThreads(q: string) {
  const state = useAppState();
  const indexes = useIndexes(!!q);
  // Which indexes can answer: one finishing searches again.
  const built = Object.keys(indexes).filter((k) => indexes[k]?.on && !indexes[k]?.building);
  // This machine's key is "", so a list of just it isn't an empty one.
  const ready = JSON.stringify(built);
  const any = built.length > 0 && [...q].length >= SAID_MIN;
  const [found, setFound] = useState<{ q: string; found: ConvoFound } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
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
  const facts = useItemFacts();
  const waiting = useWaiting();
  // One row per piece of work, found by its review's name too (S161).
  const names = useMemo(() => (q ? itemsHolding(state, byName(state, q).filter(here)) : []), [state.agents, state.worktrees, state.projects, state.machineOf, state.prs, state.prefs, filter, q, facts, waiting]);
  // Each thread once, at its best match, and not one found by name already;
  // the ones Observatory doesn't run are ⌘K's.
  const said = useMemo(() => {
    if (!found || !any) return [];
    const bySession = new Map(Object.values(state.agents).flatMap((a) => (a.session_id ? [[a.session_id, a] as const] : [])));
    const seen = new Set(names.flatMap(({ item }) => item.threads.map((t) => t.id)));
    const out: { agent: Agent; hit: ConvoHit }[] = [];
    // Until the new words are answered, what was found for the last ones
    // stays where it says these too.
    const hits = found.q === q ? found.found.hits : found.found.hits.filter((h) => stillSays(h, q));
    for (const hit of hits) {
      const agent = bySession.get(hit.session);
      if (!agent || seen.has(agent.id) || !here(agent)) continue;
      seen.add(agent.id);
      out.push({ agent, hit });
    }
    return out;
  }, [found, q, any, names, state.agents, state.machineOf, filter]);
  const answered = found?.q === q;
  return {
    names,
    said,
    /** Not while what was said is still being looked for. */
    looked: !any || failed || answered,
    nothingSaid: any && !failed && answered && !found?.found.hits.some((h) => said.some((s) => s.hit === h) || names.some(({ item }) => item.threads.some((t) => t.session_id === h.session))),
    failed: any && failed,
  };
}

/** Under a project's row while a search is on: the threads found in it. */
export function FoundUnder({ rows, q, project, onMenu }: { rows: FoundRow[]; q: string; project: string; onMenu: OpenMenu }) {
  if (!rows.length) return null;
  return (
    <div className="found-list found-under">
      <Group id={`sidebar.found.${project}.${q}`} items={rows} limit={SHOWN}>
        {(shown) => shown.map((r) => <Row key={r.key} row={r} inProject onMenu={onMenu} />)}
      </Group>
    </div>
  );
}

/** At the list's foot: found threads whose project isn't in the list, what
 *  wasn't found, and the offer to index your conversations. */
export function FoundRest({ search: { q, words, loose, none, nothingSaid, failed }, onMenu }: { search: ReturnType<typeof useSidebarSearch>; onMenu: OpenMenu }) {
  if (!q) return null;
  return (
    <div className="found">
      {none && <p className="found-none">No project matches “{q}”.</p>}
      {loose.length > 0 && (
        <Group id="sidebar.found.loose" title="Threads elsewhere" items={loose} limit={SHOWN} hint="Found threads whose project isn't in this list">
          {(shown) => <div className="found-list">{shown.map((r) => <Row key={r.key} row={r} onMenu={onMenu} />)}</div>}
        </Group>
      )}
      {failed && <p className="found-none">Couldn't search what was said. Type again to retry.</p>}
      {nothingSaid && <p className="found-none">No thread said “{q}”.</p>}
      {words && q.length >= 2 && <IndexOffer />}
    </div>
  );
}

/** Open a found thread: at what was said, when that's how it was found. */
export function openFound(row: FoundRow) {
  if ("hit" in row) return openThread(row.agent, row.hit.matched, row.hit.at);
  setState({ view: "sessions" });
  // Found only by a review's name, it opens that review.
  selectAgent(row.by.includes(row.item.lead) ? row.item.opens : row.by[0]);
}

function Row({ row, inProject = false, onMenu }: { row: FoundRow; inProject?: boolean; onMenu: OpenMenu }) {
  if ("hit" in row) return <SaidRow agent={row.agent} hit={row.hit} inProject={inProject} onMenu={onMenu} />;
  const { item } = row;
  return <SideThreadRow agent={item.lead} item={item} inProject={inProject} onOpen={() => openFound(row)} onMenu={onMenu} />;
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
      onClick={(e) => activeClick(e, agent) || openFound({ key: agent.id, agent, hit })}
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
