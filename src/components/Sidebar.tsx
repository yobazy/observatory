import { useMemo, useRef, useState, useEffect } from "react";
import {
  STATUS_ORDER,
  daemonName,
  getState,
  projectAgents,
  setState,
  sortedProjects,
  useAppState,
} from "../nebula/store";
import type { Agent, Project } from "../nebula/types";
import { UsageChip } from "./Usage";
import { AutomationsButton } from "./Automations";
import { ActivityGlyph, LoadMeter } from "./Activity";
import { Pet } from "./Pet";
import { LooseRows } from "./LooseSand";
import { AwayDigest } from "./AwayDigest";
import { ProjectIcon, useProjectColorStyle, useProjectMenu } from "./ProjectIcon";
import { FollowUps, PriorityMark } from "./Organize";
import { UncommittedEntry } from "./Uncommitted";
import { IdeasEntry } from "./Ideas";
import { ParkNotice } from "./Park";
import { InboxEntry } from "./Inbox";
import { createFolder, deleteFolder, moveFolder, moveInFolder, moveProject, moveToFolder, renameFolder, shiftFolder, toggleFolder } from "../nebula/organize";
import { allTags, cleanTag, layout, matches, type ProjectFolder } from "../nebula/folders";
import { carriedTags } from "../nebula/threadtags";
import { FolderGlyph } from "./ProjectOrganize";
import { ContextMenu, type MenuItem } from "./Menu";
import { ConfirmDialog, TextDialog, type ConfirmDialogSpec, type TextDialogSpec } from "./Dialogs";
import { reorderKey, useReorder, type DropInto } from "./useReorder";
import { useBatches } from "../nebula/batch";
import { openLeadChat, useLeadCalls, useLeads } from "../nebula/leadCalls";
import { petLabel, QUIET, type Call, type LeadEntry } from "../nebula/leadChat";
import { LeadAvatar } from "./LeadAvatar";
import { ChatRow } from "./ProjectChat";
import { StatusLanes, WaitingCard } from "./SidebarLanes";
import { Fold } from "./Fold";
import { GroupToggle, RiverActions } from "./SidebarRiver";
import { Sessions } from "./Sessions";
import { PreviewArea } from "./HoverPreview";
import { clickProject, isOpen, setSidebarPrefs, useSidebarPrefs } from "../nebula/sidebarLayout";
import { BoardGlyph, GearGlyph, ListGlyph, MachineTag, PanelGlyph, RecentPanel, StatusPips, UpdateReady } from "./SidebarParts";
import { ActiveThreads, CHIP_EMPTY, ListChips, useChipProjects, useListChip, useNeedsOnly } from "./SidebarChips";
export { PanelGlyph, ProjectDot } from "./SidebarParts";

/** The drop group (useReorder's `data-drop-into`) of the projects in no
 *  folder; a folder's is its id. */
const LOOSE = "";

/** A project held over a folder goes into it; over the list, out of its folder. */
const fileInto = (own: string): DropInto => ({
  own,
  onDrop: (repo, into) => void moveToFolder(repo, into === LOOSE ? null : into),
});

import { selectAgent } from "./selectAgent";
export { selectAgent };

export function Sidebar({
  onAddProject,
  onHide,
  onDispatch,
  onNewTask,
}: {
  onAddProject: () => void;
  onHide: () => void;
  onDispatch: () => void;
  onNewTask: (worktree?: string) => void;
}) {
  const state = useAppState();
  const side = useSidebarPrefs();
  const river = side.layout === "river";
  const byStatus = river && side.groupBy === "status";
  // In the river the count tiles live in the status bar, while it's shown.
  const tilesInBar = river && state.prefs.statusBar !== false;
  const boardOn = useBatches().some((b) => !b.dismissed) || state.view === "dispatch";
  const [query, setQuery] = useState("");
  const [needsOnly, setNeedsOnly] = useNeedsOnly();
  const [chip, setChip] = useListChip();
  const search = useRef<HTMLInputElement>(null);
  const projectMenu = useProjectMenu();
  // Dragging reorders the whole list, so not while it's filtered.
  const filtered = !!query || needsOnly || !!chip;
  const projects = useMemo(() => sortedProjects(state), [state]);
  const chips = useChipProjects(projects, chip);
  // Unfiltered, the list is folders first, then the projects in none.
  const grouped = useMemo(() => layout(projects, state.prefs), [projects, state.prefs]);
  const looseRepos = grouped.loose.map((p) => p.repo_path);
  const reorder = useReorder((repo, to) => void moveProject(repo, to, looseRepos), !filtered, fileInto(LOOSE));
  const folderOrder = useReorder((id, to) => void moveFolder(id, to), !filtered);
  // The tags each project's threads carry, by repo: "#tag" finds those too.
  const threadTags = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.repo_path, carriedTags(state.prefs, projectAgents(state, p.id).map((a) => a.id))])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projects, state.prefs, state.agents, state.worktrees],
  );
  const tags = useMemo(() => allTags(state.prefs, projects.map((p) => p.repo_path), threadTags), [projects, state.prefs, threadTags]);
  // A "#tag" filter is a tag looked for across projects: a project opened
  // meanwhile turns its chip on, and ⌘K can set it.
  const queryTag = query.trim().startsWith("#") ? cleanTag(query) || null : null;
  useEffect(() => {
    if (getState().tagFilter !== queryTag) setState({ tagFilter: queryTag });
  }, [queryTag]);
  useEffect(() => {
    if (state.tagFilter && state.tagFilter !== queryTag) setQuery(`#${state.tagFilter}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.tagFilter]);
  // Hiding the sidebar drops its filter, so no chip comes on out of sight.
  useEffect(() => () => setState({ tagFilter: null }), []);
  const shown = useMemo(() => {
    // A chip narrows the list first; the filter and Needs you look within it.
    const pool = chips.shown ?? projects;
    if (query.trim()) return pool.filter((p) => matches(p, daemonName(p), state.prefs, query, threadTags[p.repo_path]));
    // Needs you: what's waiting, working or unread, and the project you're in.
    if (needsOnly)
      return pool.filter(
        (p) =>
          p.id === state.selectedProject ||
          state.missingProjects[p.id] ||
          projectAgents(state, p.id).some((a) => a.status === "needs_feedback" || a.status === "running" || a.unseen),
      );
    return pool;
  }, [projects, chips.shown, query, needsOnly, state, threadTags]);
  const hiddenCount = (chips.shown ?? projects).length - shown.length;
  // The order on screen, which ⌘1–9 count in: a folded folder's projects aren't.
  const onScreen = filtered ? shown : [...grouped.folders.flatMap((g) => (g.folder.collapsed ? [] : g.projects)), ...grouped.loose];
  const keyOf = (p: Project) => (filtered ? null : onScreen.indexOf(p));

  const row = (p: Project, i: number, count: number, move: (to: number) => void) => {
    // Active shows each project's active threads in place of its tasks.
    const open = river && chip !== "active" && isOpen(side, p.id, state.selectedProject);
    return (
    <div className={river ? `river-item${open ? " is-open" : ""}` : undefined}>
    <ProjectRow
      open={river ? open : undefined}
      onPick={() => {
        if (river) setSidebarPrefs(clickProject(side, p.id, state.selectedProject));
        setState({ selectedProject: p.id });
      }}
      project={p}
      index={keyOf(p)}
      agents={projectAgents(state, p.id)}
      live={Object.values(state.terminals).some(
        (t) => t.alive && t.run_command !== null && state.worktrees[t.worktree_id]?.project_id === p.id,
      )}
      selected={p.id === state.selectedProject}
      onMenu={projectMenu.openFor}
      onKeyDown={(e) => !filtered && reorderKey(e, i, count, move)}
    />
    {river && <RiverActions project={p} onNewTask={onNewTask} />}
    {river && (
      // A press on a task mustn't start dragging the project.
      <Fold open={open} className="river-tasks" onPointerDown={(e) => e.stopPropagation()}>
        <Sessions compact projectId={p.id} onNewTask={onNewTask} onHide={() => setSidebarPrefs({ folded: p.id })} />
      </Fold>
    )}
    {chip === "active" && <ActiveThreads projectId={p.id} />}
    </div>
    );
  };

  const [folderMenu, setFolderMenu] = useState<{ items: MenuItem[]; x: number; y: number; label: string } | null>(null);
  const [folderDialog, setFolderDialog] = useState<TextDialogSpec | ConfirmDialogSpec | null>(null);
  const openFolderMenu = (e: React.MouseEvent, folder: ProjectFolder) => {
    e.preventDefault();
    const all = state.prefs.projectFolders ?? [];
    const at = all.findIndex((f) => f.id === folder.id);
    const items: MenuItem[] = [
      {
        label: "Rename folder…",
        run: () =>
          setFolderDialog({
            kind: "text",
            title: "Rename folder",
            label: "Folder name",
            initial: folder.name,
            submit: "Rename",
            onSubmit: async (name) => void (await renameFolder(folder.id, name)),
          }),
      },
      ...(at > 0 ? [{ label: "Move up", run: () => void shiftFolder(folder.id, -1), separated: true }] : []),
      ...(at < all.length - 1 ? [{ label: "Move down", run: () => void shiftFolder(folder.id, 1), separated: at === 0 }] : []),
      {
        label: "Delete folder…",
        destructive: true,
        separated: true,
        run: () =>
          setFolderDialog({
            kind: "confirm",
            title: `Delete ${folder.name}?`,
            message: folder.projects.length
              ? `The folder goes and its ${folder.projects.length === 1 ? "project goes" : `${folder.projects.length} projects go`} back to the list. Nothing else changes.`
              : "The folder goes. Nothing else changes.",
            confirm: "Delete folder",
            onConfirm: async () => void (await deleteFolder(folder.id)),
          }),
      },
    ];
    setFolderMenu({ items, x: e.clientX, y: e.clientY, label: `${folder.name} actions` });
  };

  // ⌥⌘P jumps to the project filter (⌘P opens a file); ⌘1–9 picks a project.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      if (e.code === "KeyP" && e.altKey) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (/^[1-9]$/.test(e.key)) {
        const p = onScreen[Number(e.key) - 1];
        if (p) {
          e.preventDefault();
          setSidebarPrefs({ folded: null });
          setState({ selectedProject: p.id });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onScreen]);

  return (
    <nav className="sidebar" aria-label="Projects">
      <div className="sidebar-top" data-tauri-drag-region>
        <span className="wordmark" data-tauri-drag-region>
          {/* A build run from the source, beside the installed app, says so
              in place of the name: the row has no room for both. */}
          {import.meta.env.DEV ? (
            <span className="dev-badge" title="Observatory, a development build run from the source">
              DEV
            </span>
          ) : (
            "Observatory"
          )}
        </span>
        <span className="sidebar-actions">
          <LinkDot />
          <button
            className="icon-btn"
            title={river ? "Shrink the sidebar to icons (⌘B)" : "Hide the sidebar (⌘B)"}
            aria-label={river ? "Shrink the sidebar to icons" : "Hide the sidebar"}
            onClick={onHide}
          >
            <PanelGlyph />
          </button>
        </span>
      </div>
      {river && <GroupToggle />}

      {/* The cards and the projects scroll as one, so a long list of what
          finished never leaves the projects out of reach. */}
      <PreviewArea className="sidebar-scroll">
        {byStatus ? (
          <StatusLanes />
        ) : (
          <>
        <WaitingCard />
        <AwayDigest onOpen={selectAgent} />
        <ParkNotice />
        <FollowUps />
        {!tilesInBar && (
          <div className="side-entries">
            <UncommittedEntry />
            <IdeasEntry />
            <InboxEntry />
          </div>
        )}

        {!river && <RecentPanel projects={projects} onMenu={projectMenu.openFor} />}

        <div className="projects-head">
          <h2 title="Every project nebula knows. Right-click one for folders, a name of your own, tags, its icon and color.">
            Projects <span className="projects-count">{projects.length}</span>
          </h2>
          <button
            className="icon-btn"
            onClick={() =>
              setFolderDialog({
                kind: "text",
                title: "New folder",
                label: "Folder name",
                initial: "",
                submit: "Create folder",
                note: "Put projects in it by dragging them onto it, or from their right-click menu: Move to folder.",
                onSubmit: async (name) => void (await createFolder(name)),
              })
            }
            title="New folder: group projects together"
            aria-label="New folder"
          >
            <FolderGlyph plus />
          </button>
          <button className="icon-btn" onClick={onAddProject} title="Add a project: a git folder for nebula to run agents in (⌘O)" aria-label="Add project">
            +
          </button>
        </div>

        <TopLeadRow />

        <div className="project-search has-toggle">
          <input
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown[0]) {
                setState({ selectedProject: shown[0].id });
                setQuery("");
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder={`Filter ${projects.length} projects`}
            aria-label="Filter projects"
            aria-keyshortcuts="Alt+Meta+P"
            title="Filter projects (⌥⌘P)"
            spellCheck={false}
          />
          <button
            className="needs-toggle"
            aria-pressed={needsOnly}
            onClick={() => setNeedsOnly(!needsOnly)}
            title={needsOnly ? "Show every project" : "Show only projects with something waiting, working or unread"}
          >
            Needs you
          </button>
        </div>
        <ListChips chip={chip} onChip={setChip} counts={{ pinned: chips.all.pinned.length, recent: 0, active: chips.activeThreads }} />

        {tags.length > 0 && (
          <div className="tag-filter" aria-label="Filter by tag">
            {tags.map((t) => {
              const on = query.trim().toLowerCase() === `#${t}`;
              return (
                <button
                  key={t}
                  className={`tag-chip${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() => setQuery(on ? "" : `#${t}`)}
                  title={on ? "Show every project again" : `Show only projects tagged #${t}, or with threads tagged #${t}`}
                >
                  #{t}
                </button>
              );
            })}
          </div>
        )}

        {!filtered && grouped.folders.length > 0 && (
          <ul className="folder-list" ref={folderOrder.list} aria-label="Folders">
            {grouped.folders.map(({ folder, projects: inside }, i, all) => {
              // Folders drag by their heading; their projects drag on their own.
              const { onPointerDown, ...item } = folderOrder.item(folder.id);
              return (
                <li key={folder.id} {...item}>
                  <FolderGroup
                    folder={folder}
                    projects={inside}
                    row={row}
                    onMenu={openFolderMenu}
                    onHeadDown={onPointerDown}
                    onHeadKey={(e) => reorderKey(e, i, all.length, (to) => void moveFolder(folder.id, to))}
                  />
                </li>
              );
            })}
          </ul>
        )}

        <ul className="project-list is-loose" ref={reorder.list} data-drop-into={filtered ? undefined : LOOSE}>
          {(filtered ? shown : grouped.loose).map((p, i, list) => (
            <li key={p.id} {...reorder.item(p.repo_path)}>
              {row(p, i, list.length, (to) => void moveProject(p.repo_path, to, looseRepos))}
            </li>
          ))}
          {needsOnly && !query && hiddenCount > 0 && (
            <li className="project-quiet">
              <button className="link-btn" onClick={() => setNeedsOnly(false)} title="These have nothing waiting, working or unread. Show them too.">
                {hiddenCount} quiet {hiddenCount === 1 ? "project" : "projects"}
              </button>
            </li>
          )}
          {!state.loaded && shown.length === 0 && (
            <li>
              <LooseRows label="Loading projects…" />
            </li>
          )}
          {shown.length === 0 && state.loaded && !needsOnly && (
            <li className="project-empty">
              {chip && !query ? (
                CHIP_EMPTY[chip]
              ) : query ? (
                `No project matches “${query}”.`
              ) : (
                <>
                  <p>No projects yet.</p>
                  <button className="btn" onClick={onAddProject}>
                    Add a project <kbd>⌘O</kbd>
                  </button>
                </>
              )}
            </li>
          )}
        </ul>
          </>
        )}
      </PreviewArea>

      {projectMenu.element}
      {folderMenu && <ContextMenu {...folderMenu} onClose={() => setFolderMenu(null)} />}
      {folderDialog?.kind === "text" && <TextDialog d={folderDialog} onClose={() => setFolderDialog(null)} />}
      {folderDialog?.kind === "confirm" && <ConfirmDialog d={folderDialog} onClose={() => setFolderDialog(null)} />}
      <Pet on={state.prefs.pet !== false} />
      <UpdateReady />
      <footer className="sidebar-foot">
        {/* The status bar's usage item stands in for it while shown. */}
        {(state.prefs.statusBar === false || state.prefs.statusBarHidden?.includes("usage")) && <UsageChip />}
        <AutomationsButton />
        <button
          className={`icon-btn foot-gear${state.view === "activity" ? " is-on" : ""}`}
          onClick={() => setState({ view: state.view === "activity" ? "sessions" : "activity" })}
          aria-pressed={state.view === "activity"}
          aria-label="Activity"
          title="Activity: what's running in your projects, and the CPU and memory it takes (⌥⌘U)"
        >
          <ActivityGlyph />
        </button>
        <button className="icon-btn foot-gear" onClick={onDispatch} aria-label="Dispatch" title="Dispatch: your to-do list (⇧⌘N)">
          <ListGlyph />
        </button>
        {boardOn && (
          <button
            className={`icon-btn foot-gear${state.view === "dispatch" ? " is-on" : ""}`}
            onClick={() => setState({ view: state.view === "dispatch" ? "sessions" : "dispatch" })}
            aria-pressed={state.view === "dispatch"}
            aria-label="Dispatch board"
            title="Dispatch board: every dispatched task"
          >
            <BoardGlyph />
          </button>
        )}
        <button
          className={`icon-btn foot-gear${state.view === "settings" ? " is-on" : ""}`}
          onClick={() => setState({ view: state.view === "settings" ? "sessions" : "settings" })}
          aria-pressed={state.view === "settings"}
          aria-label="Settings"
          title="Settings (⌘,)"
        >
          <GearGlyph />
        </button>
      </footer>
    </nav>
  );
}

/** A folder of projects: its header folds it away, keeping what's inside
 *  waiting, working or unread in sight, and drags it among the folders. Its
 *  projects drag among themselves, onto another folder, or out to the list;
 *  a project dragged onto it goes in. */
function FolderGroup({
  folder,
  projects,
  row,
  onMenu,
  onHeadDown,
  onHeadKey,
}: {
  folder: ProjectFolder;
  projects: Project[];
  row: (p: Project, i: number, count: number, move: (to: number) => void) => React.ReactNode;
  onMenu: (e: React.MouseEvent, folder: ProjectFolder) => void;
  onHeadDown: (e: React.PointerEvent<HTMLElement>) => void;
  onHeadKey: (e: React.KeyboardEvent) => void;
}) {
  const state = useAppState();
  const reorder = useReorder((repo, to) => void moveInFolder(folder.id, repo, to), true, fileInto(folder.id));
  const agents = projects.flatMap((p) => projectAgents(state, p.id));
  const needs = agents.filter((a) => a.status === "needs_feedback").length;
  const running = agents.filter((a) => a.status === "running").length;
  const unseen = agents.filter((a) => a.status === "finished" && a.unseen).length;
  const open = !folder.collapsed;
  return (
    <section className={`folder${open ? " is-open" : ""}`} aria-label={`${folder.name} folder`} data-drop-into={folder.id}>
      <button
        className="folder-head"
        onClick={() => void toggleFolder(folder.id)}
        onContextMenu={(e) => onMenu(e, folder)}
        onPointerDown={onHeadDown}
        onKeyDown={onHeadKey}
        aria-expanded={open}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        title={`${folder.name}: ${projects.length} ${projects.length === 1 ? "project" : "projects"}. Click to ${open ? "fold it away" : "open it"}; drag to move it; right-click to rename or delete it. Drag a project onto it to put it in.`}
      >
        <span className="folder-chev" aria-hidden>▸</span>
        <FolderGlyph open={open} />
        <span className="folder-name">{folder.name}</span>
        <span className="folder-count">{projects.length}</span>
        {!open && (
          <span className="project-meta">
            <StatusPips needs={needs} running={running} unseen={unseen} />
          </span>
        )}
      </button>
      <Fold open={open}>
        <ul className="project-list in-folder" ref={reorder.list}>
          {projects.map((p, i) => (
            <li key={p.id} {...reorder.item(p.repo_path)}>
              {row(p, i, projects.length, (to) => void moveInFolder(folder.id, p.repo_path, to))}
            </li>
          ))}
          {projects.length === 0 && <li className="folder-empty">Empty. Drag a project here, or right-click one and pick Move to folder.</li>}
        </ul>
      </Fold>
    </section>
  );
}

function ProjectRow({
  project,
  index,
  agents,
  selected,
  live,
  open,
  onPick,
  onMenu,
  onKeyDown,
}: {
  open?: boolean;
  onPick: () => void;
  project: Project;
  index: number | null;
  agents: Agent[];
  selected: boolean;
  live: boolean;
  onMenu: (e: React.MouseEvent, project: Project) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}) {
  const needs = agents.filter((a) => a.status === "needs_feedback").length;
  const unseen = agents.filter((a) => a.status === "finished" && a.unseen).length;
  const running = agents.filter((a) => a.status === "running").length;
  const ordered = [...agents].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
  );
  const summary = [
    needs && `${needs} waiting`,
    running && `${running} working`,
    unseen && `${unseen} unread`,
  ]
    .filter(Boolean)
    .join(", ");
  const colorStyle = useProjectColorStyle(project);
  const { missingProjects, prefs } = useAppState();
  const missing = !!missingProjects[project.id];
  const tags = prefs.projectTags?.[project.repo_path] ?? [];

  return (
    <button
      className={`project-row${selected ? " is-selected" : ""}${colorStyle ? " has-color" : ""}${missing ? " is-missing" : ""}`}
      style={colorStyle}
      onClick={onPick}
      onContextMenu={(e) => onMenu(e, project)}
      onKeyDown={onKeyDown}
      aria-expanded={open}
      aria-keyshortcuts={index !== null ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
      aria-current={selected ? "page" : undefined}
      title={
        missing
          ? `Folder not found: ${project.repo_path}`
          : `${project.name}\n${project.repo_path}${summary ? `\n${summary}` : ""}\nRight-click for folders, a name of your own, tags, icon and color.`
      }
    >
      <span className="project-line">
        {open !== undefined && <span className="river-chev" aria-hidden>▸</span>}
        <ProjectIcon project={project} />
        <span className="project-name">{project.name}</span><MachineTag id={project.id} />
        <PriorityMark priority={prefs.projectPriorities?.[project.repo_path]} />
        <LeadMark projectId={project.id} />
        {live && <span className="live-dot" title="Dev server running" aria-label="Dev server running" />}
        <span className="project-meta">
          <LoadMeter projectId={project.id} />
          {missing && (
            <span className="project-badge badge-missing" title="Folder not found. Right-click to locate it.">
              !
            </span>
          )}
          <StatusPips needs={needs} running={running} unseen={unseen} />
          {running + needs + unseen === 0 && index !== null && index < 9 && (
            <kbd className="project-key">⌘{index + 1}</kbd>
          )}
        </span>
      </span>
      {tags.length > 0 && <span className="project-tags">{tags.map((t) => `#${t}`).join("  ")}</span>}
      {/* One segment per live session, ordered by urgency; an open project
          in the river shows the sessions themselves instead. */}
      {!open && <span
        className="spectrum"
        aria-label={summary || `${agents.length} sessions`}
        title={`${summary || `${agents.length} ${agents.length === 1 ? "session" : "sessions"}`}\nOne segment per session, most urgent first: coral is waiting on you, blue working, green finished and unread, grey finished, pink stopped with an error.`}
      >
        {ordered.length === 0 ? (
          <span className="spectrum-empty" />
        ) : (
          ordered.map((a) => (
            <span key={a.id} className={`seg seg-${a.status}${a.unseen ? " is-unseen" : ""}`} />
          ))
        )}
      </span>}
    </button>
  );
}

/** A project's running lead, after its name: its face (S30), which hops
 *  with a count when the lead has something for you, and a click opens
 *  the project's chat (S29). Inside the row's button, so it's a span; the
 *  pet in the project's header reaches it by keyboard. */
function LeadMark({ projectId }: { projectId: string }) {
  const leads = useLeads();
  const lead = leads.find((l) => l.projectId === projectId);
  const mine = useMemo(() => (lead ? [lead] : []), [lead]);
  const calls = useLeadCalls(mine);
  if (!lead) return null;
  const call = calls[lead.agentId] ?? QUIET;
  return (
    <span
      className={`lead-pet${call.calling ? " is-calling" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        openLeadChat(lead.agentId);
      }}
      title={`${leadTitle(lead, call)}\nClick to chat with it.`}
      aria-label={leadTitle(lead, call)}
      role="img"
    >
      <LeadAvatar pet={lead.pet} size={20} />
      {call.calling && <span className="lead-badge">{call.count}</span>}
    </span>
  );
}

const leadTitle = (lead: LeadEntry, call: Call) =>
  `${lead.title}${lead.model ? ` (${lead.model})` : ""}: ${petLabel(lead.pet).toLowerCase()}. ${
    call.why === "ask" ? `It has ${call.count === 1 ? "a question" : `${call.count} questions`} for you.` : call.why === "unread" ? "It has an unread reply." : "Nothing new."
  }`;

/** The top lead's chat, "All projects", at the top of the projects list. */
function TopLeadRow() {
  const top = useLeads().find((l) => l.projectId === null);
  return top ? <ChatRow lead={top} /> : null;
}

function LinkDot() {
  const link = useAppState().link;
  const label =
    link.state === "connected"
      ? `Connected to daemon (pid ${link.daemonPid})`
      : link.state === "connecting"
        ? "Connecting to daemon"
        : "Daemon not connected";
  return <span className={`link-dot link-${link.state}`} title={label} aria-label={label} />;
}
