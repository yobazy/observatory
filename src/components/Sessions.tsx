import { isDetached } from "../nebula/branches";
import { useEffect, useMemo, useRef, useState } from "react";
import { ProjectIdeas } from "./Ideas";
import {
  getState,
  projectWorktrees,
  setState,
  threadAgents,
  useAppState,
  worktreeAgents,
  worktreeTerminals,
} from "../nebula/store";
import { withoutAddedLine } from "../nebula/addedLines";
import { KIND_LABEL } from "../nebula/status";
import { request } from "../nebula/client";
import { attempt } from "../nebula/attempt";
import { shipKind } from "../nebula/git";
import { BandRunButton, BandRunLine, ProjectRun } from "./Run";
import { PrLine } from "./Pr";
import { useHoverPreview } from "./HoverPreview";
import { EditorButton } from "./Editor";
import { useRowMenu, type Seed } from "./RowMenu";
import { PanelGlyph } from "./SidebarParts";
import { ProjectIcon, useProjectColorStyle } from "./ProjectIcon";
import { locateProject } from "../nebula/relocate";
import { sameSession, type Agent, type SessionRef, type TerminalTab, type Worktree } from "../nebula/types";
import { moveTask } from "../nebula/organize";
import { TagChip, TagListDialog } from "./Organize";
import { chipFor, hasTerms, searchTerms, tagCounts, tagList, threadShows, toggleChip } from "../nebula/threadtags";
import { tagProjectNow } from "../nebula/taggingRunner";
import type { DesktopPrefs } from "../nebula/theme";
import { reorderKey, useReorder } from "./useReorder";
import { useItems } from "../nebula/itemsNow";
import { AgentRow, PicksContext, type OpenMenu, type Picks } from "./SessionRow";
import { LooseRows } from "./LooseSand";
import { BandCost, BranchGlyph, CompareLink, ProjectHeadMenu, ProjectLeadPet, ShellGlyph, DeleteWorktreeButton, ContactSheet, ListMotion } from "./SessionsParts";
import { BranchNoteLine } from "./BranchNote";
import { GitLine } from "./GitLine";
import { ShipButton } from "./ShipButton";
export { ShipButton };
import { BranchMore } from "./BranchMore";
import { MachineTag } from "./MachineTag";
import { PickBar } from "./PickBar";
import { copyFinished, copyName } from "../nebula/copyName.ts";
import { FinishedCopies, isQuiet, QuietBranches } from "./QuietBranches";
import { branchLabel } from "../nebula/quietBranches";

/** Re-render once a minute so relative times stay honest. */
function useMinuteTick() {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
}

type NewTask = (worktree?: string, seed?: Seed) => void;

/** What the list is narrowed to: a search's words, and the tag chips on. */
type Filter = { terms: string[]; tags: string[]; prefs: DesktopPrefs };

/** A task matches on its name, prompts, agent, model or branch, and on
 *  every chip's tag when any are on. */
function agentMatches(a: Agent, wt: Worktree, f: Filter): boolean {
  return threadShows(f.prefs, a.id, f.tags, f.terms, [
    a.name,
    a.custom_harness ?? KIND_LABEL[a.kind],
    a.model,
    wt.branch,
    ...a.recent_prompts.map((p) => withoutAddedLine(p.text)),
  ]);
}

/** Terminals carry no tags, so a chip hides them. */
function terminalMatches(t: TerminalTab, wt: Worktree, f: Filter): boolean {
  return !f.tags.length && hasTerms(f.terms, [t.name, t.run_command, wt.branch]);
}

const filtering = (f: Filter) => f.terms.length > 0 || f.tags.length > 0;

/** A project's tasks: by default the column for the project you're in. In
 *  the river sidebar (`compact`) it's the list alone, for `projectId`, under
 *  that project's row: no header, tag editing or search box of its own. */
export function Sessions({ onNewTask, onHide, projectId, compact }: { onNewTask: NewTask; onHide: () => void; projectId?: string; compact?: boolean }) {
  const state = useAppState();
  useMinuteTick();
  const rowMenu = useRowMenu(onNewTask, true);
  const preview = useHoverPreview();
  const shownId = projectId ?? state.selectedProject;
  const project = shownId ? state.projects[shownId] : undefined;
  const colorStyle = useProjectColorStyle(project);
  const worktrees = useMemo(
    () => (project ? projectWorktrees(state, project.id) : []),
    [state, project],
  );
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  const terms = useMemo(() => searchTerms(query), [query]);
  // The tag chips that are on: only threads carrying all of them show.
  const [chips, setChips] = useState<string[]>([]);
  const [editingTags, setEditingTags] = useState(false);
  const [tagging, setTagging] = useState(false);
  const tags = project ? tagList(state.prefs, project.repo_path) : [];
  // A search and chips belong to the project they were set in. A tag looked
  // for across projects (the sidebar's "#tag", or ⌘K) turns its chip on.
  useEffect(() => setQuery(""), [project?.id]);
  useEffect(() => {
    const s = getState();
    const id = projectId ?? s.selectedProject;
    const p = id ? s.projects[id] : undefined;
    setChips(p ? chipFor(s.tagFilter, tagList(s.prefs, p.repo_path)) : []);
  }, [project?.id, state.tagFilter]);
  // A chip whose tag was deleted or renamed lets go.
  const tagKey = tags.join("\n");
  const on = useMemo(() => chips.filter((t) => tags.includes(t)), [chips, tagKey]);
  const filter = useMemo((): Filter => ({ terms, tags: on, prefs: state.prefs }), [terms, on, state.prefs]);
  const threads = useMemo(() => {
    const wts = new Set(worktrees.map((w) => w.id));
    return threadAgents(state).filter((a) => wts.has(a.worktree_id));
  }, [state, worktrees]);
  const counts = useMemo(
    () => (project ? tagCounts(threads, state.prefs, project.repo_path) : new Map<string, number>()),
    [threads, state.prefs, project],
  );
  // The first row a search or chip shows, top to bottom: Enter opens it.
  const firstMatch = useMemo((): SessionRef | null => {
    if (!filtering(filter)) return null;
    for (const wt of worktrees) {
      const agents = [...worktreeAgents(state, wt.id), ...worktreeAgents(state, wt.id, true)];
      const a = agents.find((a) => agentMatches(a, wt, filter));
      if (a) return { Agent: a.id };
      const t = worktreeTerminals(state, wt.id).find((t) => terminalMatches(t, wt, filter));
      if (t) return { Terminal: t.id };
    }
    return null;
  }, [state, worktrees, filter]);

  const bandsRef = useRef<HTMLDivElement>(null);
  const [pickedIds, setPicked] = useState<Set<string>>(() => new Set());
  // Where a ⇧⌘-click range starts: the last row clicked without ⇧.
  const anchor = useRef<string | null>(null);
  const picked = useMemo(() => [...pickedIds].map((id) => state.agents[id]).filter(Boolean), [pickedIds, state.agents]);
  const clearPicks = () => setPicked(new Set());
  // Picks out of sight mustn't be acted on: a new project or search drops them.
  useEffect(() => {
    clearPicks();
    anchor.current = null;
  }, [project?.id, query, on]);
  const openAgent = state.selectedSession && "Agent" in state.selectedSession ? state.selectedSession.Agent : null;
  const picks: Picks = {
    ids: pickedIds,
    click: (e, id) => {
      if (e.shiftKey && e.metaKey) {
        // The range runs in the order the rows are shown, across branches.
        const rows = [...(bandsRef.current?.querySelectorAll<HTMLElement>("[data-agent]") ?? [])].map((el) => el.dataset.agent!);
        const from = rows.indexOf(anchor.current ?? openAgent ?? id);
        const to = rows.indexOf(id);
        const range = from < 0 ? [id] : rows.slice(Math.min(from, to), Math.max(from, to) + 1);
        setPicked(new Set([...pickedIds, ...range]));
        return true;
      }
      if (e.metaKey) {
        anchor.current = id;
        // The first ⌘-click keeps the open task in, as Finder keeps its selection.
        const next = new Set(pickedIds.size || !openAgent || !state.agents[openAgent] ? pickedIds : [openAgent]);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setPicked(next);
        return true;
      }
      anchor.current = id;
      if (pickedIds.size) clearPicks();
      return false;
    },
  };
  // Esc lets go of the picks, unless it's meant for a terminal or a field.
  useEffect(() => {
    if (!pickedIds.size) return;
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (e.key !== "Escape" || (el && el !== document.body && !el.closest(".bands"))) return;
      clearPicks();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickedIds.size]);

  // ⌘F finds a task, unless usage or settings lie over the list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (compact || !e.metaKey || e.altKey || e.ctrlKey || e.key !== "f" || getState().view !== "sessions") return;
      // In the Read view, ⌘F finds in the thread instead.
      if (document.activeElement?.closest(".reader")) return;
      e.preventDefault();
      searchBox.current?.focus();
      searchBox.current?.select();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Right-clicking one of several picked tasks acts on all of them.
  const onMenu: OpenMenu = (e, target) =>
    "Agent" in target && pickedIds.has(target.Agent.id) && picked.length > 1
      ? rowMenu.openForMany(e, picked, clearPicks)
      : rowMenu.openFor(e, target);

  if (!project) {
    return (
      <section className="sessions sessions-empty">
        {state.loaded ? <p>Pick a project on the left.</p> : <LooseRows count={4} size={24} label="Loading projects…" />}
      </section>
    );
  }

  const band = (wt: Worktree) => (
    <Band key={wt.id} worktree={wt} filter={filter} onNewTask={onNewTask} onMenu={onMenu} onDelete={rowMenu.deleteWorktree} compact={compact} />
  );
  // The narrow list folds away branches with nothing on them or left to do;
  // a search looks through them all.
  const quiet = compact && !filtering(filter) ? worktrees.filter((wt) => isQuiet(state, wt)) : [];

  // PROTOTYPE: the fold, on by window.__copyFold.
  const finished = compact && !filtering(filter) && (window as { __copyFold?: boolean }).__copyFold ? worktrees.filter((wt) => copyFinished(state.copies[wt.id])) : [];

  return (
    <section
      className={`sessions${colorStyle ? " has-color" : ""}${compact ? " is-compact" : ""}`}
      style={colorStyle}
      aria-label={`${project.name} sessions`}
    >
      {!compact && <header className="sessions-head top-band" data-tauri-drag-region>
        <ProjectIcon project={project} size={20} />
        <div className="sessions-title" data-tauri-drag-region>
          <h1 title={project.name}>
            <span className="sessions-name">{project.name}</span>
          </h1>
          <p className="sessions-path" title={project.repo_path}>{project.repo_path.replace(/^\/Users\/[^/]+/, "~")}</p>
          <ProjectIdeas repo={project.repo_path} />
        </div>
        <div className="sessions-actions">
          <ProjectLeadPet projectId={project.id} />
          <ProjectHeadMenu project={project} />
          <button className="icon-btn" title="Hide tasks (⌥⌘B)" aria-label="Hide tasks" onClick={onHide}>
            <PanelGlyph />
          </button>
          {worktrees[0]?.is_main && <ProjectRun worktree={worktrees[0]} />}
          <button className="btn btn-primary" onClick={() => onNewTask()} title="New task (⌘N)">
            New task
          </button>
        </div>
      </header>}

      {state.missingProjects[project.id] && (
        <div className="folder-missing" role="alert">
          <span>
            This project's folder isn't at <code>{project.repo_path.replace(/^\/Users\/[^/]+/, "~")}</code> any more.
            Renamed or moved it? Point the project at its new place.
          </span>
          <button className="btn btn-sm" onClick={() => void locateProject(project)}>
            Locate…
          </button>
        </div>
      )}

      {/* Before the project has a tag, only the link to make some. */}
      {(!compact || tags.length > 0) && <div className="thread-chips" role="group" aria-label="Show threads tagged">
        {tags.map((t) => (
          <TagChip
            key={t}
            repo={project.repo_path}
            tag={t}
            on={on.includes(t)}
            title={
              on.includes(t)
                ? on.length > 1
                  ? `Stop narrowing to #${t}`
                  : "Show every thread again"
                : on.length
                  ? `Narrow to threads tagged #${t} too`
                  : `Show only threads tagged #${t}`
            }
            onClick={() => setChips(toggleChip(on, t))}
          >
            <span className="thread-chip-count">{counts.get(t) ?? 0}</span>
          </TagChip>
        ))}
        {!compact && <button
          className={`link-btn thread-chips-edit${tags.length ? "" : " is-alone"}`}
          title="Add, rename or delete this project's tags for its threads"
          onClick={() => setEditingTags(true)}
        >
          Edit tags…
        </button>}
        {tags.length > 0 && project && !compact && (
          <button
            className="link-btn thread-chips-edit"
            title="Have the tagging command tag this project's untagged threads now"
            disabled={tagging}
            onClick={() => {
              setTagging(true);
              void tagProjectNow(project.repo_path).finally(() => setTagging(false));
            }}
          >
            {tagging ? "Tagging…" : "Tag untagged"}
          </button>
        )}
      </div>}

      {!compact && <div className="sessions-search">
        <input
          ref={searchBox}
          type="search"
          placeholder="Search tasks"
          aria-label="Search tasks"
          aria-keyshortcuts="Meta+F"
          title="Search tasks by name, prompt, agent, model or branch (⌘F)"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (query) setQuery("");
              else e.currentTarget.blur();
            } else if (e.key === "Enter" && firstMatch) {
              e.preventDefault();
              setState({ selectedSession: firstMatch });
            }
          }}
        />
        {query ? (
          <button
            className="sessions-search-clear"
            title="Clear search (Esc)"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              searchBox.current?.focus();
            }}
          >
            ×
          </button>
        ) : (
          <kbd>⌘F</kbd>
        )}
      </div>}
      <PicksContext.Provider value={picks}>
      <div className="bands" ref={bandsRef} data-preview onMouseOver={preview.onMouseOver} onMouseLeave={preview.onMouseLeave}>
        {!compact && <ListMotion attr="agent" />}
        {worktrees.filter((wt) => !quiet.includes(wt) && !finished.includes(wt)).map(band)}
        <FinishedCopies worktrees={finished}>{band}</FinishedCopies>
        <QuietBranches worktrees={quiet}>{band}</QuietBranches>
        {on.length > 0 && !firstMatch ? (
          <p className="sessions-no-match">
            No threads tagged {on.map((t) => `#${t}`).join(" and ")}
            {terms.length > 0 && <> match “{query.trim()}”</>}.{" "}
            <button className="link-btn" onClick={() => setChips([])}>
              Show all
            </button>
          </p>
        ) : (
          terms.length > 0 && !firstMatch && <p className="sessions-no-match">No tasks match “{query.trim()}”.</p>
        )}
      </div>
      </PicksContext.Provider>
      {picked.length > 1 && <PickBar agents={picked} onClear={clearPicks} />}
      {rowMenu.element}
      {preview.element}
      {editingTags && <TagListDialog repo={project.repo_path} onClose={() => setEditingTags(false)} />}
    </section>
  );
}

function Band({
  worktree,
  filter,
  onNewTask,
  onMenu,
  onDelete,
  compact,
}: {
  worktree: Worktree;
  filter: Filter;
  onNewTask: NewTask;
  onMenu: OpenMenu;
  onDelete: (worktree: Worktree) => void;
  /** In the river sidebar: rows in one line, and an empty branch's next
   *  steps as its head's icons. */
  compact?: boolean;
}) {
  const state = useAppState();
  const [showArchived, setShowArchived] = useState(false);
  // A filtered list is no order to drag rows into.
  const searching = filtering(filter);
  const reorder = useReorder((id, to, seen) => {
    const a = getState().agents[id];
    if (a) void moveTask(a, to, seen);
  }, !searching);
  // Mid-drag, rows keep the order the drag began with.
  const sorted = worktreeAgents(state, worktree.id);
  const ordered = reorder.frozen
    ? [...sorted].sort((a, b) => rank(reorder.frozen!, a.id) - rank(reorder.frozen!, b.id))
    : sorted;
  const agents = searching ? ordered.filter((a) => agentMatches(a, worktree, filter)) : ordered;
  // A builder and its reviews are one row (S161), found by any of their names.
  const all = useItems(state, ordered);
  const items = searching ? all.filter((i) => i.threads.some((a) => agents.includes(a))) : all;
  const allArchived = worktreeAgents(state, worktree.id, true);
  const archived = searching ? allArchived.filter((a) => agentMatches(a, worktree, filter)) : allArchived;
  const allTerminals = worktreeTerminals(state, worktree.id);
  const terminals = searching ? allTerminals.filter((t) => terminalMatches(t, worktree, filter)) : allTerminals;
  // Picking an archived task elsewhere (the follow-up list) shows it here;
  // archiving the open one leaves the list as it was.
  const selectedId = state.selectedSession && "Agent" in state.selectedSession ? state.selectedSession.Agent : null;
  const selectedArchived = archived.some((a) => a.id === selectedId);
  useEffect(() => {
    if (selectedArchived) setShowArchived(true);
    // Only on a pick (each makes a new selection, even of the same task),
    // not when the open task becomes archived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.selectedSession]);
  const git = state.git[worktree.id];
  const pr = state.prs[worktree.id];
  // Draft, opened from the narrow list's ⋯ rather than a button of its own;
  // it closes for good when there's no longer anything to commit.
  const [drafting, setDrafting] = useState(false);
  const commitable = !!git && !("error" in git) && shipKind(git, worktree) === "commit";
  useEffect(() => {
    if (drafting && !commitable) setDrafting(false);
  }, [drafting, commitable]);

  if (searching && !agents.length && !archived.length && !terminals.length) return null;
  // A search or chip shows the archived tasks it finds without being asked.
  const archivedOpen = showArchived || searching;
  const empty = !searching && agents.length === 0 && terminals.length === 0;

  return (
    <section className="band">
      <header className="band-head" onContextMenu={(e) => onMenu(e, { Worktree: worktree })}>
        <span className="band-title">
          <span className="band-branch" title={compact ? `${worktree.branch}\n${worktree.path}` : worktree.path}>
            <BranchGlyph />
            <span className="band-branch-name" dir="auto">{isDetached(worktree) ? copyName(worktree, state.copies[worktree.id]) : compact ? branchLabel(worktree.branch) : worktree.branch}</span>
            {compact && <MachineTag id={worktree.id} />}
          </span>
          {worktree.is_main && <span className="band-note">main checkout</span>}
          <CompareLink worktreeId={worktree.id} />
          <BandCost worktreeId={worktree.id} />
        </span>
        <span className="band-actions">
          {git && !("error" in git) && (
            <ShipButton worktree={worktree} git={git} compact={compact} draft={compact ? { open: drafting, set: setDrafting } : undefined} />
          )}
          {/* The narrow list keeps Ship; the rest is in ⋯ (BranchMore). */}
          {!compact && !worktree.is_main && <BandRunButton worktree={worktree} />}
          {!compact && <EditorButton worktree={worktree} />}
          {!compact && (
            <button
              className="icon-btn"
              title="New shell in this checkout"
              aria-label={`New shell in ${worktree.branch}`}
              onClick={() =>
                void attempt(
                  request("CreateTerminal", { worktree: worktree.id, name: null }).then((c) => {
                    if (c && "Terminal" in c) setState({ selectedSession: { Terminal: c.Terminal } });
                  }),
                )
              }
            >
              <ShellGlyph />
            </button>
          )}
          {!compact && (
            <button
              className="icon-btn"
              title={`New task on ${worktree.branch}`}
              aria-label={`New task on ${worktree.branch}`}
              onClick={() => onNewTask(worktree.id)}
            >
              +
            </button>
          )}
          {!compact && <DeleteWorktreeButton worktree={worktree} empty={empty} onDelete={onDelete} />}
          {compact && <BranchMore worktree={worktree} git={git} onMenu={onMenu} onNewTask={() => onNewTask(worktree.id)} onDraft={() => setDrafting(true)} archived={{ count: archived.length, shown: showArchived, toggle: () => setShowArchived((v) => !v) }} />}
        </span>
      </header>
      <BranchNoteLine worktree={worktree} />
      {/* Where its code and its pull request stand, as one line of chips. */}
      <div className="branch-stats">
        {git && <GitLine git={git} worktree={worktree} compact={compact} landed={compact && copyFinished(state.copies[worktree.id]) || compact && pr?.kind === "found" && (pr.pr.state === "merged" || pr.pr.state === "closed")} />}
        {git && !("error" in git) && <PrLine worktree={worktree} git={git} />}
      </div>
      <BandRunLine worktree={worktree} />

      <ul className="rows" ref={reorder.list}>
        {items.map((item, i) => (
          <li key={item.lead.id} {...reorder.item(item.lead.id)}>
            <AgentRow
              agent={item.lead}
              item={item}
              compact={compact}
              onMenu={onMenu}
              onKeyDown={searching ? undefined : (e) => reorderKey(e, i, items.length, (to) => void moveTask(item.lead, to, items.map((x) => x.lead.id)))}
            />
          </li>
        ))}
        {terminals.map((t) => (
          <li key={t.id}>
            <TerminalRow tab={t} onMenu={onMenu} />
          </li>
        ))}
        {empty && !compact && (
          <li className="rows-empty">
            <button className="link-btn" onClick={() => onNewTask(worktree.id)}>
              Start a task on this branch
            </button>
          </li>
        )}
      </ul>

      {archived.length > 0 && (
        <>
          {/* In the narrow list, showing them is in the branch's ⋯. */}
          {!searching && (!compact || showArchived) && (
            <button className="archived-toggle" onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? "Hide" : "Show"} {archived.length} archived
            </button>
          )}
          {/* A search lists what it found as rows; otherwise the archive is a
              contact sheet of the plates its threads made. */}
          {archivedOpen &&
            (searching ? (
              <ul className="rows rows-archived">
                {archived.map((a) => (
                  <li key={a.id}>
                    <AgentRow agent={a} onMenu={onMenu} />
                  </li>
                ))}
              </ul>
            ) : (
              <ContactSheet agents={archived} selectedId={selectedId} onMenu={onMenu} />
            ))}
        </>
      )}
    </section>
  );
}

/** Where `id` stands in `ids`; those missing go last. */
function rank(ids: string[], id: string): number {
  const i = ids.indexOf(id);
  return i < 0 ? ids.length : i;
}

function TerminalRow({ tab, onMenu }: { tab: TerminalTab; onMenu: OpenMenu }) {
  const selected = sameSession(useAppState().selectedSession, { Terminal: tab.id });
  return (
    <button
      className={`row row-terminal${selected ? " is-selected" : ""}`}
      onClick={() => setState({ selectedSession: { Terminal: tab.id } })}
      onContextMenu={(e) => onMenu(e, { Terminal: tab })}
    >
      <span className="row-glyph" aria-hidden>
        <ShellGlyph />
      </span>
      <span className="row-main">
        <span className="row-name">{tab.name}</span>
        <span className="row-prompt">
          {tab.run_command ?? (tab.alive ? "Shell" : "Shell, not running")}
        </span>
      </span>
    </button>
  );
}
