import { oneEach } from "../nebula/itemsNow";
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
import { LoadMeter } from "./Activity";
import { LooseRows } from "./LooseSand";
import { ProjectIcon, useProjectColorStyle, useProjectMenu } from "./ProjectIcon";
import { SyncMark, useSyncLine } from "./SyncMark";
import { PriorityMark } from "./Organize";
import { ParkNotice } from "./Park";
import { InboxFeed } from "./InboxFeed";
import { ChatsList } from "./ChatsList";
import { createFolder, deleteFolder, moveFolder, moveProject, renameFolder, shiftFolder } from "../nebula/organize";
import { allTags, cleanTag, matches, type ProjectFolder } from "../nebula/folders";
import { sidebarList } from "../nebula/hiddenProjects";
import { LastThreads } from "./LastThreads";
import { SidebarFound } from "./SidebarFound";
import { HiddenProjects } from "./HiddenProjects";
import { MachineSwitch } from "../web/machines";
import { FolderGroup, fileInto, LOOSE } from "./SidebarFolder";
import { carriedTags } from "../nebula/threadtags";
import { FolderGlyph } from "./ProjectOrganize";
import { ContextMenu, type MenuItem } from "./Menu";
import { useRowMenu, type Seed } from "./RowMenu";
import { useAddMenuItems, type AddWay } from "./AddProjectDialog";
import { ConfirmDialog, TextDialog, type ConfirmDialogSpec, type TextDialogSpec } from "./Dialogs";
import { reorderKey, useReorder } from "./useReorder";
import { LeadMark, LinkDot, TopLeadRow } from "./SidebarLead";
import { Fold } from "./Fold";
import { ListMotion } from "./ListMotion";
import { RiverActions } from "./SidebarRiver";
import { Sessions } from "./Sessions";
import { ShowAllThreads } from "./ThreadsPage";
import { openThreads } from "../nebula/threadsNav";
import { PreviewArea } from "./HoverPreview";
import { clickProject, foldAllProjects, isOpen, openOnPick, setOpen, setSidebarPrefs, useSidebarPrefs } from "../nebula/sidebarLayout";
import { MachineTag, PanelGlyph, RecentPanel, StatusPips, UpdateReady } from "./SidebarParts";
import { useIsPhone } from "../web/phone";
import { GoToButton } from "../web/GoTo";
import { ActiveThreads, CHIP_EMPTY, ListChips, useChipProjects, useListChip, useNeedsOnly } from "./SidebarChips";
import { Group } from "./Group";
import { RECENT_SHOWN } from "../nebula/listChips";
export { PanelGlyph, ProjectDot } from "./SidebarParts";
import { selectAgent } from "./selectAgent";
import { useShowInList } from "./showInList";
export { selectAgent };

/** The list beside the app rail: one page at a time, the projects and their
 *  threads (Threads) or one feed of what needs you (Inbox). */
export function Sidebar({
  onAddProject,
  onHide,
  onNewTask,
}: {
  onAddProject: (way?: AddWay, machine?: string | null) => void;
  onHide: () => void;
  onNewTask: (worktree?: string, seed?: Seed) => void;
}) {
  const state = useAppState();
  const side = useSidebarPrefs();
  const river = side.layout === "river";
  const phone = useIsPhone();
  const { page } = side, inbox = page === "inbox";
  const [query, setQuery] = useState("");
  const [needsOnly, setNeedsOnly] = useNeedsOnly();
  const [chip, setChip] = useListChip();
  useShowInList(() => (setQuery(""), setNeedsOnly(false), setChip(null)));
  const search = useRef<HTMLInputElement>(null);
  const [inSearch, setInSearch] = useState(false);
  const projectMenu = useProjectMenu();
  const rowMenu = useRowMenu(onNewTask);
  // Dragging reorders the whole list, so not while it's filtered.
  const filtered = !!query || needsOnly || !!chip;
  // Hidden projects (S94) wait under Hidden at the foot, out of the rest.
  const list = useMemo(() => sidebarList(sortedProjects(state), state.prefs), [state]);
  const projects = list.shown;
  const chips = useChipProjects(projects, chip);
  // Unfiltered, the list is folders first, then the projects in none.
  const grouped = list.grouped;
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
  const onScreen = filtered ? shown : list.keyed;
  const keyOf = (p: Project) => (filtered ? null : onScreen.indexOf(p));

  // Active shows each project's active threads in place of its tasks.
  const opened = (p: Project) => river && chip !== "active" && isOpen(side, p.id, state.selectedProject);

  const row = (p: Project, i: number, count: number, move: (to: number) => void) => {
    const open = opened(p);
    const fold = (to: boolean) => setSidebarPrefs((s) => setOpen(s, p.id, state.selectedProject, to));
    const tasksId = `river-tasks-${p.id}`;
    return (
    <div className={river ? `river-item${open ? " is-open" : ""}` : undefined}>
    {river && chip !== "active" && (
      // Its own button, beside the row's: folds or opens it without going
      // there; ⌥-click folds or opens every project (Finder's way).
      <button
        className="river-chev-btn"
        aria-expanded={open}
        aria-controls={tasksId}
        aria-label={`${open ? "Fold" : "Open"} ${p.name}`}
        title={`${open ? "Fold" : "Open"} ${p.name} (⌥-click: every project)`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => (e.altKey ? foldAllProjects(Object.keys(state.projects), !open) : fold(!open))}
      >
        <span className="chev" aria-hidden>
          ▸
        </span>
      </button>
    )}
    <ProjectRow
      open={river && chip !== "active" ? open : undefined}
      onPick={() => {
        if (river) setSidebarPrefs(clickProject(side, p.id, state.selectedProject));
        setState({ selectedProject: p.id });
      }}
      project={p}
      index={keyOf(p)}
      agents={oneEach(state, projectAgents(state, p.id))}
      live={Object.values(state.terminals).some(
        (t) => t.alive && t.run_command !== null && state.worktrees[t.worktree_id]?.project_id === p.id,
      )}
      selected={p.id === state.selectedProject}
      onMenu={projectMenu.openFor}
      tasksId={river && chip !== "active" ? tasksId : undefined}
      onKeyDown={(e) => {
        // ← folds and → opens, as in a tree; ⌥↑/⌥↓ still move it.
        const bare = !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey;
        if (river && chip !== "active" && bare && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          fold(e.key === "ArrowRight");
        } else if (!filtered) reorderKey(e, i, count, move);
      }}
    />
    {river && <RiverActions project={p} onNewTask={onNewTask} />}
    {river && (
      // A press on a task mustn't start dragging the project.
      <Fold open={open} id={tasksId} className="river-tasks" onPointerDown={(e) => e.stopPropagation()}>
        <Sessions compact projectId={p.id} onNewTask={onNewTask} onHide={() => fold(false)} />
        <ShowAllThreads projectId={p.id} />
      </Fold>
    )}
    {chip === "active" && <ActiveThreads projectId={p.id} onMenu={rowMenu.openFor} />}
    </div>
    );
  };

  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);
  const addItems = useAddMenuItems(onAddProject);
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
        // The filter is on Threads: from the Inbox, or Settings over it, go there first.
        if (getState().view === "settings") setState({ view: "sessions" });
        setSidebarPrefs({ page: "threads" });
        requestAnimationFrame(() => {
          search.current?.focus();
          search.current?.select();
        });
      } else if (/^[1-9]$/.test(e.key)) {
        const p = onScreen[Number(e.key) - 1];
        if (p) {
          e.preventDefault();
          setSidebarPrefs((s) => openOnPick(s, p.id));
          // It leaves the page over the threads (appHooks.ts): a field being
          // typed in there saves first, as it does when you click away.
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          // Settings covers the list: the project you're already in leaves it too.
          setState((s) => ({ selectedProject: p.id, ...(s.view === "settings" ? { view: "sessions" as const } : {}) }));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onScreen]);

  return (
    <nav className={`sidebar${inbox ? " is-inbox" : ""}`} aria-label={page === "chats" ? "Chats" : inbox ? "Inbox" : "Projects"}>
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
          {phone && !inbox && <GoToButton />}
          <button
            className="icon-btn"
            title="Hide the list; the rail stays (⌘B)"
            aria-label="Hide the list"
            onClick={onHide}
          >
            <PanelGlyph />
          </button>
        </span>
      </div>
      {/* Over what it filters, and clear of the pet at the list's foot. On
          the phone it's in the dock, within thumb's reach. */}
      {!phone && <MachineSwitch />}

      <PreviewArea className="sidebar-scroll">
        <ListMotion attr="agent" scope={page} />
        <ParkNotice />
        {page !== "threads" ? (
          inbox ? <InboxFeed /> : <ChatsList onMenu={rowMenu.openFor} />
        ) : (
          <>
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
          <button
            className="icon-btn"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setAddMenu({ x: r.left, y: r.bottom + 4 });
            }}
            title="Add a project: browse to a folder, clone one, or create one (⌘O for the dialog)"
            aria-label="Add project"
            aria-haspopup="menu"
          >
            +
          </button>
        </div>

        <TopLeadRow />

        <div className="project-search has-toggle">
          <input
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setInSearch(true)}
            onBlur={() => setInSearch(false)}
            // A click into it picks what's there, so typing starts a new
            // filter; a second click puts the caret where you point.
            onMouseDown={(e) => {
              if (!query || document.activeElement === e.currentTarget) return;
              e.preventDefault();
              e.currentTarget.select();
            }}
            onKeyDown={(e) => {
              const back = query ? null : document.querySelector<HTMLElement>(".last-threads .found-list button");
              if (e.key === "Enter" && back) back.click();
              else if (e.key === "Enter" && !shown[0]) {
                // No project: the first thread found under the list.
                document.querySelector<HTMLElement>(".found-list button")?.click();
              } else if (e.key === "Enter") {
                setState({ selectedProject: shown[0].id });
                setQuery("");
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Filter"
            aria-label="Filter projects"
            aria-keyshortcuts="Alt+Meta+P"
            title="Filter projects, and find threads by name or by what was said in them (⌥⌘P)"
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
        {inSearch && !query && <LastThreads onOpened={() => search.current?.blur()} onMenu={rowMenu.openFor} />}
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
          {/* Recent shows its first few, then "Show N more". */}
          <Group id={`sidebar.${chip ?? "all"}`} items={filtered ? shown : grouped.loose} limit={chip === "recent" ? RECENT_SHOWN : undefined} inList>
            {(ps) =>
              ps.map((p, i, list) => (
                <li key={p.id} {...reorder.item(p.repo_path)}>
                  {row(p, i, list.length, (to) => void moveProject(p.repo_path, to, looseRepos))}
                </li>
              ))
            }
          </Group>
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
          {shown.length === 0 && state.loaded && !needsOnly && !query && (
            <li className="project-empty">
              {chip ? (
                CHIP_EMPTY[chip]
              ) : (
                <>
                  <p>{list.hidden.length ? "Every project is hidden. Unhide one below." : "No projects yet."}</p>
                  <button className="btn" onClick={() => onAddProject()}>
                    Add a project <kbd>⌘O</kbd>
                  </button>
                </>
              )}
            </li>
          )}
        </ul>
        {state.loaded && (
          <SidebarFound query={query} open={shown.filter(opened).map((p) => p.id)} noProject={shown.length === 0 && !needsOnly} onMenu={rowMenu.openFor} />
        )}
        {list.hidden.length > 0 && <HiddenProjects projects={list.hidden} onMenu={projectMenu.openFor} />}
          </>
        )}
      </PreviewArea>

      {projectMenu.element}
      {rowMenu.element}
      {folderMenu && <ContextMenu {...folderMenu} onClose={() => setFolderMenu(null)} />}
      {addMenu && (
        <ContextMenu
          {...addMenu}
          label="Add a project"
          items={addItems}
          onClose={() => setAddMenu(null)}
        />
      )}
      {folderDialog?.kind === "text" && <TextDialog d={folderDialog} onClose={() => setFolderDialog(null)} />}
      {folderDialog?.kind === "confirm" && <ConfirmDialog d={folderDialog} onClose={() => setFolderDialog(null)} />}
      {/* Where the pet in the corner stands (CornerPet.tsx), so it covers no thread. */}
      {state.prefs.pet !== false && <div className="pet-ground" aria-hidden />}
      <UpdateReady />
    </nav>
  );
}

function ProjectRow({
  project,
  index,
  agents,
  selected,
  live,
  open,
  tasksId,
  onPick,
  onMenu,
  onKeyDown,
}: {
  open?: boolean;
  /** The id of its tasks' fold, in the river. */
  tasksId?: string;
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
  const synced = useSyncLine(project.repo_path);
  // Keep a distinguishing suffix visible for repositories with the same prefix.
  const parts = /^(.{10,})([a-zA-Z0-9_-]{5})$/u.exec(project.name);

  return (
    <button
      className={`project-row${selected ? " is-selected" : ""}${colorStyle ? " has-color" : ""}${missing ? " is-missing" : ""}`}
      style={colorStyle}
      onClick={onPick}
      onContextMenu={(e) => onMenu(e, project)}
      onKeyDown={onKeyDown}
      aria-expanded={open}
      aria-controls={tasksId}
      aria-keyshortcuts={[open !== undefined && "ArrowLeft ArrowRight", index !== null && "Alt+ArrowUp Alt+ArrowDown"].filter(Boolean).join(" ") || undefined}
      aria-current={selected ? "page" : undefined}
      title={
        missing
          ? `Folder not found: ${project.repo_path}`
          : `${project.name}\n${project.repo_path}${summary ? `\n${summary}` : ""}${synced ? `\n${synced}` : ""}\nRight-click for folders, a name of your own, tags, icon and color.`
      }
    >
      <span className="project-line">
        {/* Room for the chevron, which is a button of its own over it. */}
        {open !== undefined && <span className="river-chev" aria-hidden />}
        <ProjectIcon project={project} />
        <span className="project-name">
          {parts ? <><span>{parts[1]}</span><span>{parts[2]}</span></> : project.name}
        </span>
        <MachineTag id={project.id} />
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
          <SyncMark repo={project.repo_path} />
          <StatusPips needs={needs} running={running} unseen={unseen} onWorking={() => openThreads({ tab: "working", project: project.id })} />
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
