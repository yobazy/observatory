// The Threads page (S123): every thread across projects and machines in one
// list, in tabs for Active, Needs you, Working, Done and Archived, each with
// its count, sorted by one key and filtered to one project (threadsPage.ts).
// A row opens its thread; right-click gives its usual menu. It opens from the
// rail, ⌘K, a sidebar project's "Show all" and its "in progress" mark.
import { treeName } from "../nebula/copies";
import { useRef, useState } from "react";
import { projectTwins, setState, threadAgents, useAppState, type State } from "../nebula/store";
import { standingNow, useStandings } from "../nebula/standingNow";
import { relativeTime, statusReason } from "../nebula/status";
import { ASK_FACTS, groupsNow, useItemFacts } from "../nebula/itemsNow";
import { ItemLine, ItemUnread, ReviewOpen } from "./StageLine";
import { verdictOf } from "../nebula/verdicts";
import { counts, groups, pipelinesShown, projectChoices, rows, SORTS, TABS, type PageStore, type ThreadRow } from "../nebula/threadsPage";
import { usePipelineFailures } from "../nebula/pipelineFailuresLoad";
import { openThreads, setThreadsNav, useThreadsNav } from "../nebula/threadsNav";
import type { Agent } from "../nebula/types";
import { useOverlayKeys } from "./Overlay";
import { ContextMenu, type MenuItem } from "./Menu";
import { useRowMenu, type Seed } from "./RowMenu";
import { threadRowKey } from "../nebula/organize";
import { StateWord } from "./StateWord";
import { MachineTag } from "./MachineTag";
import { PrGlyph } from "./Pr";
import { RailButton } from "./RailButton";
import { selectAgent } from "./selectAgent";
import { Empty, newTask } from "./Marks";
import { Group } from "./Group";
import { PipelineFailures } from "./PipelineFailureRow";
import "../threadsPage.css";

/** The page's view of the store; counting needs no more of the state words
 *  than what they say over a status, which tabs go by. */
export function pageStore(s: State, words = true): PageStore {
  return {
    threads: threadAgents(s),
    worktrees: s.worktrees,
    nameOf: (id) => treeName(s.worktrees[id], s),
    projects: s.projects,
    machineOf: s.machineOf,
    prs: s.prs,
    twins: projectTwins(s),
    groups: groupsNow(s),
    asks: ASK_FACTS,
    extras: (a) => ({ standing: standingNow(a), ...(words ? { reason: statusReason(a), safe: verdictOf(a)?.tone === "done" } : {}) }),
  };
}

/** Rows a group shows before "Show N more": a page has room for more than a
 *  panel's five. */
const PAGE_LIMIT = 20;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ThreadsPage({ onNewTask }: { onNewTask: (worktree?: string, seed?: Seed) => void }) {
  const state = useAppState();
  // A ✅ verdict can make a thread Ready for review.
  useItemFacts();
  const { tab, sort, project } = useThreadsNav();
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const rowMenu = useRowMenu(onNewTask);
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number; label: string } | null>(null);

  // Failing n8n pipelines need you too (S146): counted, and listed above
  // the threads in Needs you.
  const pipes = usePipelineFailures();
  const store = { ...pageStore(state), pipelines: pipes.rows };
  const choices = projectChoices(store);
  // A project gone since (deleted, or its last thread) is every project.
  const filter = { project: project && choices.some((c) => c.id === project) ? project : null };
  const n = counts(store, filter);
  const list = rows(store, tab, sort, filter);
  const failing = tab === "needs" ? pipelinesShown(store, filter) : [];
  const projectName = filter.project ? choices.find((c) => c.id === filter.project)?.name : null;

  const menuAt = (e: React.MouseEvent, label: string, items: MenuItem[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ items, x: r.left, y: r.bottom + 4, label });
  };
  const sortMenu = (e: React.MouseEvent) =>
    menuAt(
      e,
      "Sort by",
      SORTS.map((s) => ({ label: s.label, checked: s.id === sort, run: () => setThreadsNav({ sort: s.id }) })),
    );
  const projectMenu = (e: React.MouseEvent) =>
    menuAt(e, "Project", [
      { label: "All projects", checked: !filter.project, run: () => setThreadsNav({ project: null }) },
      ...choices.map((c, i) => ({
        label: c.name,
        checked: c.id === filter.project,
        separated: i === 0,
        run: () => setThreadsNav({ project: c.id }),
      })),
    ]);

  const sub = [
    plural(n.active, "thread"),
    n.needs && `${n.needs} need${n.needs === 1 ? "s" : ""} you`,
    n.working && `${n.working} working`,
    projectName && `in ${projectName}`,
  ]
    .filter(Boolean)
    .join(" · ");

  const open = (a: Agent) => {
    selectAgent(a);
    setState({ view: "sessions" });
  };

  return (
    <section className="usage threads-page" aria-labelledby="threads-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="threads-title" ref={title} tabIndex={-1} title="Every thread across your projects and machines.">
            Threads
          </h1>
          <p className="usage-sub">{sub}</p>
        </div>
        <div className="usage-controls">
          <button className="btn btn-sm tp-pick" onClick={projectMenu} aria-haspopup="menu" title="Show one project's threads, or every project's">
            {projectName ?? "All projects"} <span aria-hidden>▾</span>
          </button>
          <button className="btn btn-sm tp-pick" onClick={sortMenu} aria-haspopup="menu" title="Sort the list (threads waiting on you stay on top)">
            Sort: {SORTS.find((s) => s.id === sort)?.label} <span aria-hidden>▾</span>
          </button>
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>

      <div className="tp-tabs" role="tablist" aria-label="Threads">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="threads-list"
            className={`tp-tab${tab === t.id ? " is-on" : ""}`}
            title={t.detail}
            onClick={() => setThreadsNav({ tab: t.id })}
          >
            {t.label}
            <span className="tp-count">{n[t.id]}</span>
          </button>
        ))}
      </div>

      <div className="usage-body tp-body" id="threads-list" role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
        <PipelineFailures rows={failing} base={pipes.base} now={Date.now()} />
        {list.length === 0 ? (
          failing.length ? null : (
            <Empty icon="threads" mark={tab === "needs" ? "good" : "none"} line={EMPTY[tab]} action={filter.project ? { label: "All projects", run: () => setThreadsNav({ project: null }) } : { label: "New task", keys: "⌘N", run: newTask }} />
          )
        ) : (
          // Needs you, then Earlier, each folding, the first few showing;
          // a tab with one kind is just its rows.
          groups(list).map((g, _, all) => (
            <Group key={`${tab}.${g.id}`} id={`threads.${tab}.${g.id}`} title={all.length > 1 ? g.title : failing.length ? "Threads" : undefined} items={g.rows} limit={PAGE_LIMIT} className="tp-group">
              {(rows) => (
                <ul className="tp-rows">
                  {rows.map((r) => (
                    <li key={r.item.key} className="has-review">
                      <PageRow row={r} onOpen={() => open(r.agent)} onMenu={(e) => rowMenu.openFor(e, { Agent: r.item.lead })} />
                      <ReviewOpen item={r.item} onOpen={open} />
                    </li>
                  ))}
                </ul>
              )}
            </Group>
          ))
        )}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {rowMenu.element}
    </section>
  );
}

const EMPTY: Record<string, string> = {
  active: "No threads yet. Each thread you start, in any project or on any machine, lists here.",
  needs: "Nothing is waiting on you. Threads that ask you something, and pipelines that fail, land here.",
  working: "Nothing is working right now. Threads busy on a turn show here while they run.",
  done: "No finished threads. Threads that end their turn show here, newest first.",
  archived: "Nothing archived. Threads you archive move here, out of the way but kept.",
};

function PageRow({ row, onOpen, onMenu }: { row: ThreadRow; onOpen: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const { agent, item, pr } = row;
  return (
    <button className="tp-row" data-agent={agent.id} onClick={onOpen} onContextMenu={onMenu} onKeyDown={(e) => void threadRowKey(e, item.lead)}>
      <span className="tp-word">
        <StateWord agent={item.speaks} />
      </span>
      <span className="tp-main">
        <span className="tp-name">{agent.name}</span>
        <span className="tp-where">
          <span>{[row.projectName, row.branch].filter(Boolean).join(" · ")}</span>
          <ItemLine item={item} plain={null} bare />
        </span>
      </span>
      <span className="tp-tags">
        <MachineTag id={agent.id} />
        {pr && (
          <span className={`git-chip pr-chip tp-pr is-${pr.state}`} title={`Pull request #${pr.number}, ${pr.state}`}>
            <PrGlyph size={10} className="glyph" />#{pr.number}
          </span>
        )}
      </span>
      <span className="tp-age" title={new Date(row.at).toLocaleString()}>
        {relativeTime(row.at)}
        <ItemUnread item={item} />
      </span>
    </button>
  );
}

/** "Show all" at the bottom of a sidebar project's thread list, when the
 *  list leaves some out (its archived threads, behind each branch's "Show
 *  N archived"): the Threads page for that project. */
export function ShowAllThreads({ projectId }: { projectId: string }) {
  const state = useAppState();
  useStandings();
  const n = counts(pageStore(state, false), { project: projectId });
  if (!n.archived) return null;
  const all = n.active + n.archived;
  return (
    <button className="link-btn tp-show-all" onClick={() => openThreads({ tab: "active", project: projectId })} title="Every thread in this project, archived ones too, on the Threads page">
      Show all {all}
    </button>
  );
}

export function ThreadsRailButton() {
  const state = useAppState();
  useStandings();
  const n = counts(pageStore(state, false), { project: null });
  return (
    <RailButton
      label="All threads"
      detail={`${plural(n.active, "thread")} across your projects and machines${n.working ? `, ${n.working} working` : ""}. Sort and filter them, or find an archived one.`}
      on={state.view === "threads"}
      onClick={() => (state.view === "threads" ? setState({ view: "sessions" }) : openThreads())}
    >
      <TableGlyph />
    </RailButton>
  );
}

/** A table: rows under a heading. */
function TableGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <rect x="2" y="2.75" width="12" height="10.5" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M2.5 6h11M2.5 9.25h11M6 6v6.8" fill="none" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}
