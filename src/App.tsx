import { useCopiesPolling } from "./nebula/copies";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelGlyph, Sidebar, selectAgent } from "./components/Sidebar";
import { Sessions } from "./components/Sessions";
import { AppRail } from "./components/AppRail";
import { getSidebarPrefs, setSidebarPrefs, type ListPage } from "./nebula/sidebarLayout";
import { TerminalPane } from "./components/TerminalPane";
import { LaunchDialog } from "./components/LaunchDialog";
import { DispatchDialog } from "./components/DispatchDialog";
import { IdeaDialog } from "./components/IdeaDialog";
import { DispatchBoard } from "./components/DispatchBoard";
import { LeadDialogHost } from "./components/LeadDialog";
import type { Seed } from "./components/RowMenu";
import { useHandoffLinks, type Handoff } from "./nebula/handoffLinks";
import { moveLaunch, useMoveRequests } from "./nebula/moveThread";
import { useNewTaskAsked } from "./components/Marks";
import type { Origin } from "./nebula/lineage";
import { DaemonGate } from "./components/DaemonGate";
import { Welcome } from "./components/Welcome";
import { Notice } from "./components/Notice";
import { ViewStage } from "./components/ViewStage";
import { AddProjectHost, openAddProject as openAdd, type AddWay } from "./components/AddProjectDialog";
import { start } from "./nebula/client";
import { startHubs } from "./nebula/hubs";
import { watchPressure } from "./nebula/machineLoadWatch";
import { startRepoIds } from "./nebula/repoIds";
import { watchAway } from "./nebula/away";
import { editHome, pickHome } from "./nebula/homeFolder";
import { useGitPolling } from "./nebula/git";
import { useListHidden } from "./components/useListHidden";
import { fitColumns, LIGHTS_PAD, RAIL_WIDTH, Resizer, RIVER, SESSIONS, SIDEBAR, startSlide, useSidebarWidth, useColumnWidth, useHidden, useMountedFor, useWindowWidth } from "./components/Resizer";
import { WaitingPanel } from "./components/WaitingPanel";
import { UsageView } from "./components/Usage";
import { MetricsView } from "./components/MetricsView";
import { Home } from "./components/Home";
import { useFluid } from "./components/FluidLayout";
import { clearHome } from "./nebula/homeDesk";
import { ActivityView } from "./components/Activity";
import { AutomationsView } from "./components/Automations";
import { PipelinesView } from "./components/Pipelines";
import { useN8nFeed } from "./nebula/n8nLoad";
import { useErrorAlertWatch } from "./nebula/errorAlertsLoad";
import { usePipelineNotices } from "./nebula/pipelineFailuresLoad";
import { usePipelineActionsFeed } from "./nebula/pipelineActions";
import { IdeasView } from "./components/Ideas";
import { MatrixView } from "./components/Matrix";
import { StagesView } from "./components/Stages";
import { addIdea, markStarted } from "./nebula/ideas";
import type { Idea } from "./nebula/ideaList";
import { InboxView } from "./components/Inbox";
import { SettingsView } from "./components/Settings";
import { useTheme } from "./nebula/theme";
import { useRunWatch, useServingWatch } from "./nebula/runs";
import { useLimitWatch } from "./nebula/limits";
import { useStallWatch } from "./nebula/stallWatch";
import { useAgentsOutWatch } from "./nebula/agentsOutWatch";
import { useCodexSessionWatch } from "./nebula/codexSessionWatch";
import { useWaitWatch } from "./nebula/waitWatch";
import { useKeepAwake } from "./nebula/awake";
import { StatusBar } from "./components/StatusBar";
import { useProgramStatusWatch } from "./nebula/programStatusWatch";
import { useStatusHooks } from "./nebula/statusHooksRunner";
import { useHealthWatch } from "./nebula/healthLoad";
import { useMainSyncWatch } from "./nebula/mainSyncRunner";
import { useSchedulesWatch } from "./nebula/schedulesLoad";
import { useMiniBoardBridge } from "./nebula/miniBoardBridge";
import { useTellAssistant } from "./nebula/assistantNote";
import { useAppMove } from "./nebula/appMove";
import { useQuickEntryBridge } from "./nebula/quickEntryBridge";
import { toggleActive, useAutoFollowUps } from "./nebula/organize";
import { useProjectSessions } from "./nebula/focus";
import { useRecentTracking } from "./nebula/recent";
import { useProjectLogos } from "./nebula/icons";
import { flash, fromSettings, getState, setState, useAppState, waitingAgents } from "./nebula/store";
import { usePrPolling } from "./nebula/prs";
import { useQueueRunner } from "./nebula/queue";
import { queueOf } from "./nebula/triageRunner";
import { useChatLead } from "./nebula/leadCalls";
import { useBrain } from "./brain";
import { useGiven } from "./nebula/given";
import { PhoneBack, usePhone } from "./web/phone";
import { PhoneTabs } from "./web/PhoneTabs";
import { ThreadMore } from "./web/ThreadSheet";
import { MachineSwitch } from "./web/machines";
import { ProjectChat } from "./components/ProjectChat";
import { ParkConfirm } from "./components/Park";
import { nextInQueue } from "./nebula/triage";
import { openQueued } from "./components/TriageQueue";
import { ReviewView } from "./components/Review";
import { UncommittedView } from "./components/Uncommitted";
import { ThreadsPage } from "./components/ThreadsPage";
import { WorkspaceView } from "./components/Workspace";
import { WorkspaceDialogs } from "./components/WorkspaceDialogs";
import { startedFor } from "./nebula/workspaceStore";
import { CompareView } from "./components/Compare";
import { GridView } from "./components/Grid";
import { MapView } from "./components/MapView";
import { useDesktopShell } from "./nebula/desktop";
import { useDelight } from "./nebula/delight";
import { useFileDrop } from "./nebula/dropfiles";
import { useFanOutPrune } from "./nebula/fanout";
import { useUpdateCheck } from "./nebula/updates";
import { useAgentCliCheck } from "./nebula/agentCli";
import { AgentCliUpdateCard } from "./components/AgentCliUpdate";
import { useFolderWatch } from "./nebula/relocate";
import { besideThread, usePreviewEvents } from "./nebula/preview";
import { useShelf } from "./nebula/shelf";
import { previousThread } from "./nebula/recentThreads";
import { HoverCard } from "./components/FileHoverCard";
import { useWorkspaceDock } from "./nebula/workspaceDock";
import { PreviewHost, usePreviewSlot } from "./components/PreviewHost";
import { NARROW_BELOW } from "./components/Canvas";
import { useColumnMode, useLeaveUsageOnSelect, useMinuteClock, useOpenThreads, useReads, textSizeKey } from "./appHooks";
import { FindInFiles, QuickOpen } from "./components/QuickOpen";
import { InspectorHost, useInspectorBeside } from "./components/Inspector";
import { toggleInspector, toggleInspectorTab } from "./nebula/inspectorStore";
import { MarkupHost } from "./components/Markup";
import { Palette, type PaletteContext } from "./components/Palette";
import { CornerPet } from "./components/CornerPet";
import { doDeps } from "./components/doActions";
import { useListForAsk } from "./components/showInList";
import { toggleMoreInProject } from "./components/MoreInProject";
import { MomentCard } from "./components/Moments";
import { TextDialog, type TextDialogSpec } from "./components/Dialogs";

type LaunchIdea = Pick<Idea, "id" | "text" | "project"> & { gemini?: import("./nebula/gemini").GeminiStart };
export default function App() {
  const [launch, setLaunch] = useState<{
    worktree: string | null;
    seed?: Seed;
    pickProject?: boolean;
    handoff?: Handoff;
    /** An idea being started (Ideas view), or Home's words (no id): its words, and the project it's in. */
    idea?: LaunchIdea;
    /** A thread moving here from another project (moveThread.ts). */
    moving?: { agentId: string; name: string; origin?: Origin };
    /** The workspace the thread joins once it's started (workspaceStore.ts). */
    workspace?: string;
  } | null>(null);
  // A fresh key gives each opening its own dialog.
  const [launchKey, setLaunchKey] = useState(0);
  const launchUp = useRef(false);
  launchUp.current = !!launch;
  const openLaunch = useCallback((worktree?: string, seed?: Seed, workspace?: string) => {
    // ⌘N again over New task: it's up already, with what you've typed.
    if (launchUp.current && !worktree && !seed) return;
    setLaunchKey((k) => k + 1);
    setLaunch({ worktree: worktree ?? null, seed, workspace });
  }, []);
  // A task handed over by an observatory:// link, once the projects are in.
  useHandoffLinks(
    useCallback((handoff: Handoff) => {
      setLaunchKey((k) => k + 1);
      setLaunch({ worktree: null, handoff });
    }, []),
  );
  // Moving a thread opens its brief and lets you pick the destination.
  useMoveRequests(
    useCallback((m) => {
      setState({ view: "sessions" });
      setLaunchKey((k) => k + 1);
      setLaunch(moveLaunch(m));
    }, []),
  );
  // New task asked for elsewhere: an empty state's next step, or a worktree
  // left over on a lead's desk.
  useNewTaskAsked(openLaunch);
  // Dispatch, the day's to-do list; `text` is a list to paste in to begin with.
  const [dispatch, setDispatch] = useState<{ text: string; ideas?: Idea[] } | null>(null);
  const openDispatch = useCallback((text = "", ideas?: Idea[]) => {
    setLaunch(null);
    setDispatch({ text, ideas });
  }, []);
  // Quick capture (the global hotkey, the menu bar): from anywhere, so the
  // project is picked in the dialog, or the list goes to Dispatch. With no
  // project to start a task in, Dispatch is all there is.
  const openCapture = useCallback(() => {
    setState({ view: "sessions" });
    if (!Object.keys(getState().projects).length) return openDispatch();
    setDispatch(null);
    if (launchUp.current) return;
    setLaunchKey((k) => k + 1);
    setLaunch({ worktree: null, pickProject: true });
  }, [openDispatch]);
  // Start an idea as a task: the new-task box, written in, in its project,
  // over the page you're on until it starts.
  const startIdea = useCallback((idea: LaunchIdea) => {
    setLaunchKey((k) => k + 1);
    setLaunch({ worktree: null, pickProject: true, idea });
  }, []);
  const dispatchIdeas = (ideas: Idea[]) => openDispatch("", ideas);
  const saveIdea = useCallback((text: string, projectId: string | null) => {
    const repo = projectId ? getState().projects[projectId]?.repo_path ?? null : null;
    void addIdea(text, repo, { kind: "capture" }).then((made) => {
      if (!made) return;
      setLaunch(null);
      flash(repo ? `Saved to Ideas, under ${getState().projects[projectId!]?.name}` : "Saved to Ideas, Unsorted");
    });
  }, []);
  const openAgent = useCallback((id: string) => {
    const a = getState().agents[id];
    if (a) selectAgent(a);
  }, []);
  useDesktopShell(openCapture, openAgent);
  const [columnMode, setColumnMode] = useColumnMode();
  const setGrid = useCallback(
    (v: boolean | ((on: boolean) => boolean)) => setColumnMode((m) => ((typeof v === "function" ? v(m === "grid") : v) ? "grid" : "single")),
    [setColumnMode],
  );
  const toggleMap = useCallback(() => setColumnMode((m) => (m === "map" ? "single" : "map")), [setColumnMode]);
  // A lead's thread shows as its project's chat (S29).
  const chatLead = useChatLead();

  const openAddProject = useCallback((way: AddWay = "start", machine?: string | null) => openAdd(way, machine), []);

  useEffect(() => {
    void start();
    startHubs();
    watchPressure();
    startRepoIds();
    watchAway();
  }, []);
  useGitPolling();
  usePrPolling();
  useCopiesPolling();
  useDelight();
  useFileDrop();
  useFanOutPrune();
  useUpdateCheck();
  useAgentCliCheck();
  useFolderWatch();
  usePreviewEvents();
  useShelf();
  useQueueRunner();
  useBrain();
  useGiven();
  useReads();
  useN8nFeed();
  usePipelineNotices();
  useErrorAlertWatch();
  usePipelineActionsFeed();
  useTheme();
  useRunWatch();
  useLimitWatch();
  useStallWatch();
  useCodexSessionWatch();
  useWaitWatch();
  useAgentsOutWatch();
  useKeepAwake();
  useProgramStatusWatch();
  useStatusHooks();
  useHealthWatch();
  useMainSyncWatch();
  useSchedulesWatch();
  useMiniBoardBridge();
  useTellAssistant();
  useServingWatch();
  useAutoFollowUps();
  useProjectSessions();
  useRecentTracking();
  useProjectLogos();
  useMinuteClock();
  useLeaveUsageOnSelect();
  useOpenThreads();
  const { view, preview, prefs } = useAppState();
  const barOn = prefs.statusBar !== false;
  // A card showing the preview has it; otherwise it lies over or beside.
  const previewSlot = usePreviewSlot();
  // Phones show one column and put the rail below the list (web/phone.tsx).
  const phone = usePhone();
  const fluid = useFluid() && !phone.on;
  const { river, sidebarW, setSidebarW } = useSidebarWidth();
  const railW = phone.on ? 0 : RAIL_WIDTH;
  const [sessionsPref, setSessionsW] = useColumnWidth(SESSIONS);
  // Hiding or showing a column slides it (startSlide) rather than snapping.
  const app = useRef<HTMLDivElement>(null);
  const [hideProjects, setHideProjects] = useListHidden(app, view === "inbox" && !phone.on, fluid && view === "home");
  const [hideTasks, setHideTasksNow] = useHidden("tasks");
  const setHideTasks = useCallback(
    (v: boolean | ((h: boolean) => boolean)) => {
      startSlide(app.current);
      setHideTasksNow(v);
    },
    [setHideTasksNow],
  );
  // The rail's Threads and Inbox: the list shows that page, sliding back if
  // ⌘B hid it. Picking the page already showing closes a page over the threads.
  const showPage = useCallback(
    (page: ListPage) => {
      // Settings covers the list, so asking for either page leaves it.
      const at = getState().view;
      // So does Decisions, whose list is always the Inbox.
      if (at === "settings" || at === "inbox" || (fluid && at === "home") || (getSidebarPrefs().page === page && !hideProjects && at !== "sessions")) setState({ view: "sessions" });
      setSidebarPrefs({ page });
      if (hideProjects || at === "inbox") setHideProjects(false);
    },
    [fluid, hideProjects, setHideProjects],
  );
  useListForAsk(() => showPage("threads"));
  const toggleMore = useCallback(() => toggleMoreInProject(hideProjects || (fluid && getState().view === "home"), () => setHideProjects(false)), [fluid, hideProjects, setHideProjects]);
  const openMap = useCallback(() => {
    if (getState().view === "sessions") return toggleMap();
    setState({ view: "sessions" });
    setColumnMode("map");
  }, [toggleMap, setColumnMode]);
  const sidebarShown = useMountedFor(hideProjects && !phone.on);
  // The river shows each project's tasks under it, so no tasks column.
  const tasksShown = useMountedFor(hideTasks || river) && !river;
  const windowW = useWindowWidth();
  // One card at a time in a narrow window or on the phone (Canvas.tsx).
  const narrow = phone.on || windowW < NARROW_BELOW;
  const [sidebarCol, sessionsW] = fitColumns(hideProjects ? null : sidebarW, hideTasks || river ? null : sessionsPref, windowW - railW);
  // The inspector sits beside the conversation when there's room (inspector.ts).
  const paneW = windowW - railW - sidebarCol - sessionsW;
  const dock = useWorkspaceDock(!previewSlot && columnMode === "single" && !chatLead && !phone.on);
  const previewBeside = dock ? dock !== "away" : !previewSlot && besideThread(preview, prefs.previewPlacement);
  const inspectorBeside = useInspectorBeside(paneW, windowW, columnMode === "single" && !chatLead && !phone.on);
  // Buttons to bring hidden columns back, at the terminal's top left — after
  // the window's traffic lights when nothing else is left of it.
  // ⌘K, open on its text ("" for none); null when closed.
  const [palette, setPalette] = useState<string | null>(null);
  const [quickOpen, setQuickOpen] = useState<"files" | "search" | null>(null);
  const [textDialog, setTextDialog] = useState<TextDialogSpec | null>(null);
  const [newIdea, setNewIdea] = useState(false);
  const paletteCtx = useMemo<PaletteContext>(
    () => ({
      newTask: () => openLaunch(),
      dispatch: () => openDispatch(),
      newIdea: () => setNewIdea(true),
      pickHome: () => void pickHome().catch((e) => flash(`Couldn't open the folder picker: ${e instanceof Error ? e.message : String(e)}`)),
      editHome,
      addProject: () => openAddProject(),
      // Settings covers both lists: from there, either goes back to them.
      toggleProjects: () => (fromSettings() ? setHideProjects(false) : setHideProjects((h) => !h)),
      showProjects: () => (fromSettings(), setHideProjects(false)),
      toggleTasks: () => (fromSettings() ? setHideTasks(false) : setHideTasks((h) => !h)),
      toggleGrid: () => setGrid((g) => !g),
      toggleMap,
      toggleMore,
      showMap: () => (setState({ view: "sessions" }), setColumnMode("map")),
      prompt: setTextDialog,
    }),
    [openLaunch, openDispatch, openAddProject, setHideProjects, setHideTasks, setGrid, toggleMap, toggleMore, setColumnMode],
  );
  // Quick entry's sends; its commands run as ⌘K's "Do:" rows do (S144).
  const quickApp = { deps: (say: typeof flash) => doDeps(paletteCtx.showMap, say), openPalette: setPalette };
  useQuickEntryBridge(quickApp);
  useAppMove(() => quickApp.deps(flash));

  // The list comes back from the rail (or ⌘B); the tasks column from here.
  const reveal = [hideTasks && !river && { label: "Show tasks (⌥⌘B)", run: () => setHideTasks(false) }].filter(Boolean) as {
    label: string;
    run: () => void;
  }[];
  // The threads beside the rail: clear of the traffic lights that reach past it.
  const atRail = hideProjects && (hideTasks || river) && !phone.on;
  const revealLeft = atRail ? `calc(${LIGHTS_PAD} + 10px)` : "10px";

  // ⌘K opens the palette; ⌘P opens a file by name, ⇧⌘F searches the files, ⇧⌘E shows the file tree (in the inspector, ⌥⌘I); ⌘N starts a task; ⇧⌘N opens Dispatch; ⌘I writes an idea down, ⇧⌘I shows them all, ⇧⌘H Home, ⇧⌘R the Matrix of what to do next, ⇧⌘L every branch by stage; ⌘O adds a project; ⌘U shows usage; ⌥⌘U what's running; ⌘, settings; ⌘+/⌘−/⌘0 size the terminal's text; ⌘J walks the triage queue (or the sessions waiting on you), ⌥⌘J shows every decision waiting; ⌘[ goes back to the thread open before this one (⇧⌘[ and ⇧⌘] go between tabs, threadTabsStore.ts); ⇧⌘A marks the open thread active, or clears the mark; ⌥⌘A lists the project's threads that aren't.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      if (e.key === "k") {
        e.preventDefault();
        setPalette((p) => (p === null ? "" : null));
      } else if (e.code === "KeyP" && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setQuickOpen((q) => (q === "files" ? null : "files"));
      } else if (e.code === "KeyE" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        toggleInspectorTab("files");
      } else if (e.code === "KeyI" && e.altKey && !e.shiftKey) {
        e.preventDefault();
        toggleInspector();
      } else if (e.code === "KeyF" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setQuickOpen((q) => (q === "search" ? null : "search"));
      } else if (e.code === "KeyG" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        toggleMap();
      } else if (e.key === "g") {
        e.preventDefault();
        setGrid((g) => !g);
      } else if (e.code === "KeyN" && e.shiftKey) {
        e.preventDefault();
        openDispatch();
      } else if (e.key === "n") {
        e.preventDefault();
        if (Object.keys(getState().projects).length) openLaunch();
        else flash("Add a project first (⌘O).");
      } else if (e.code === "KeyB" && !e.shiftKey) {
        // ⌘B hides the list beside the rail and brings it back; the rail stays.
        e.preventDefault();
        if (getState().view === "settings") return;
        if (e.altKey) setHideTasks((h) => !h);
        else setHideProjects((h) => !h);
      } else if (e.code === "KeyS" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        showPage(getState().view === "inbox" || getSidebarPrefs().page === "inbox" ? "threads" : "inbox");
      } else if (e.key === ",") {
        e.preventDefault();
        setState((s) => ({ view: s.view === "settings" ? "sessions" : "settings" }));
      } else if (e.code === "KeyU" && e.altKey) {
        e.preventDefault();
        setState((s) => ({ view: s.view === "activity" ? "sessions" : "activity" }));
      } else if (e.key === "u") {
        e.preventDefault();
        setState((s) => ({ view: s.view === "usage" ? "sessions" : "usage" }));
      } else if (e.code === "KeyI" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setState((s) => ({ view: s.view === "ideas" ? "sessions" : "ideas" }));
      } else if (e.code === "KeyR" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setState((s) => ({ view: s.view === "matrix" ? "sessions" : "matrix" }));
      } else if (e.code === "KeyH" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setState((s) => ({ view: s.view === "home" ? "sessions" : "home" }));
      } else if (e.code === "KeyL" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setState((s) => ({ view: s.view === "stages" ? "sessions" : "stages" }));
      } else if (e.key === "i" && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setNewIdea(true);
      } else if (e.key === "o") {
        e.preventDefault();
        openAddProject();
      } else if (textSizeKey(e)) {
        e.preventDefault();
      } else if (e.code === "KeyA" && e.shiftKey && !e.altKey) {
        const sel = getState().selectedSession;
        const agent = sel && "Agent" in sel ? getState().agents[sel.Agent] : undefined;
        if (!agent || agent.archived) return;
        e.preventDefault();
        void toggleActive(agent);
      } else if (e.code === "KeyA" && e.altKey && !e.shiftKey) {
        e.preventDefault();
        toggleMore();
      } else if (e.key === "[" && !e.shiftKey) {
        e.preventDefault();
        previousThread();
      } else if (e.code === "KeyJ" && e.altKey) {
        e.preventDefault();
        setState((s) => ({ view: s.view === "inbox" ? "sessions" : "inbox" }));
      } else if (e.key === "j") {
        e.preventDefault();
        const s = getState();
        const sel = s.selectedSession;
        // The triage queue first, top row down; without one, the sessions
        // waiting on you.
        const queued = nextInQueue(queueOf(s).rows, sel && "Agent" in sel ? sel.Agent : null);
        if (queued) return openQueued(queued);
        const waiting = waitingAgents(s);
        if (!waiting.length) return;
        const at = sel && "Agent" in sel ? waiting.findIndex((a) => a.id === sel.Agent) : -1;
        selectAgent(waiting[(at + 1) % waiting.length]);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [openLaunch, openDispatch, openAddProject, setHideProjects, setHideTasks, setGrid, toggleMap, toggleMore, showPage]);

  return (
    <div
      ref={app}
      className={`app${view !== "sessions" ? " is-overlay" : ""}${view === "settings" ? " is-settings" : ""}${barOn ? " has-status-bar" : ""}${river ? " is-river" : ""}${phone.on ? ` is-phone phone-${phone.pane}${phone.moving ? " phone-moving" : ""}` : ""}`}
      style={
        {
          "--w-rail": `${railW}px`,
          "--w-sidebar": `${sidebarCol}px`,
          "--w-sessions": `${sessionsW}px`,
          "--w-sidebar-full": `${sidebarW}px`,
          "--w-sessions-full": `${sessionsPref}px`,
          "--reveal-pad": reveal.length ? `calc(${revealLeft} + ${reveal.length * 30}px)` : atRail ? LIGHTS_PAD : "0px",
          // The tasks column or an overlay beside the rail: clear of the
          // traffic lights, which reach past the rail's 40px.
          "--lights-pad": hideProjects && !phone.on ? LIGHTS_PAD : "0px",
        } as React.CSSProperties
      }
    >
      {!phone.on && <AppRail listShown={!hideProjects && view !== "settings" && !(fluid && view === "home")} onPage={showPage} mapOn={columnMode === "map"} onMap={openMap} onDispatch={() => openDispatch()} />}
      <div className="column column-sidebar" hidden={!sidebarShown} inert={(view === "settings" && !phone.on) || (fluid && view === "home")}>
        {sidebarShown && (
          <>
            <Sidebar onAddProject={openAddProject} onHide={() => setHideProjects(true)} onNewTask={openLaunch} />
            {phone.on && (
              <>
                <AppRail bar listShown onPage={showPage} mapOn={false} onMap={openMap} onDispatch={() => openDispatch()} />
                <div className="phone-dock">
                  <MachineSwitch />
                </div>
              </>
            )}
            <Resizer spec={river ? RIVER : SIDEBAR} width={sidebarCol} onWidth={setSidebarW} />
          </>
        )}
      </div>
      {/* Usage and settings lie over the sessions and terminal rather than
          replacing them, so the terminal keeps its session attached. */}
      <div className="column column-sessions" inert={view !== "sessions"} hidden={!tasksShown}>
        {tasksShown && (
          <>
            <Sessions onNewTask={openLaunch} onHide={() => setHideTasks(true)} />
            <Resizer spec={SESSIONS} width={sessionsW} onWidth={setSessionsW} />
          </>
        )}
      </div>
      <div
        className={`column column-terminal${previewBeside ? " has-preview-beside" : ""}${inspectorBeside ? " has-inspector" : ""}`}
        inert={view !== "sessions"}
        data-workspace-preview={dock ?? undefined}
      >
        {phone.on && <PhoneBack onBack={phone.back} />}
        {reveal.length > 0 && !phone.on && (
          <div className="reveal" style={{ left: revealLeft }}>
            {reveal.map((r) => (
              <button key={r.label} className="icon-btn" onClick={r.run} title={r.label} aria-label={r.label}>
                <PanelGlyph />
              </button>
            ))}
          </div>
        )}
        {columnMode === "map" ? (
          <MapView onExit={() => setColumnMode("single")} onGrid={() => setColumnMode("grid")} />
        ) : columnMode === "grid" ? (
          <GridView onExit={() => setColumnMode("single")} onMap={() => setColumnMode("map")} />
        ) : chatLead ? <ProjectChat lead={chatLead} /> : <TerminalPane onNewTask={() => openLaunch()} narrow={narrow} />}
        {columnMode === "single" && !chatLead && <InspectorHost paneWidth={paneW} windowWidth={windowW} phone={phone.on} />}
        <PreviewHost docked={!!dock} />
        {columnMode === "single" && !phone.on && <WaitingPanel />}
        {phone.on && columnMode === "single" && !chatLead && <ThreadMore />}
      </div>
      {view !== "sessions" && (
        <ViewStage key={view} view={view}>
          {view === "home" && <Home app={quickApp} onDispatch={openDispatch} onMore={(text, project, gemini) => startIdea({ id: "", text, project, gemini })} onAddProject={openAddProject} />}
          {view === "usage" && <UsageView />}
          {view === "metrics" && <MetricsView onFix={(text, project) => startIdea({ id: "", text, project })} />}
          {view === "activity" && <ActivityView />}
          {view === "automations" && <AutomationsView />}
          {view === "pipelines" && <PipelinesView />}
          {view === "ideas" && <IdeasView onStart={startIdea} onDispatch={dispatchIdeas} />}
          {view === "matrix" && <MatrixView onStart={startIdea} onDispatch={dispatchIdeas} />}
          {view === "stages" && <StagesView />}
          {view === "settings" && <SettingsView />}
          {view === "inbox" && <InboxView />}
          {view === "review" && <ReviewView key={getState().review ?? ""} />}
          {view === "uncommitted" && <UncommittedView />}
          {view === "workspace" && <WorkspaceView />}
          {view === "threads" && <ThreadsPage onNewTask={openLaunch} />}
          {view === "compare" && <CompareView />}
          {view === "dispatch" && <DispatchBoard onOpenList={() => openDispatch()} />}
        </ViewStage>
      )}
      {launch && (
        <LaunchDialog
          key={launchKey}
          initialWorktree={launch.worktree}
          seed={launch.seed}
          pickProject={launch.pickProject}
          handoff={launch.handoff}
          moving={launch.moving} workspace={launch.workspace}
          onDispatch={launch.pickProject && !launch.idea ? openDispatch : undefined}
          onSaveIdea={launch.pickProject && !launch.idea ? saveIdea : undefined}
          initial={
            launch.idea
              ? {
                  task: launch.idea.text, ideaId: launch.idea.id, gemini: launch.idea.gemini,
                  projectId: Object.values(getState().projects).find((p) => p.repo_path === launch.idea!.project)?.id ?? null,
                }
              : null
          }
          onStarted={launch.idea ? (agent) => {
            if (agent !== "dispatch") setState({ view: "sessions" });
            if (!launch.idea!.id) clearHome(); else if (agent) void markStarted([launch.idea!.id], agent);
          } : launch.workspace ? (agent) => startedFor(launch.workspace!, agent) : undefined}
          onClose={() => setLaunch(null)}
        />
      )}
      <ParkConfirm />
      <LeadDialogHost />
      <WorkspaceDialogs />
      {dispatch && <DispatchDialog initialText={dispatch.text} ideas={dispatch.ideas} onClose={() => setDispatch(null)} />}
      <AddProjectHost />
      {palette !== null && <Palette key={palette} initial={palette} ctx={paletteCtx} onClose={() => setPalette(null)} />}
      {quickOpen === "files" && <QuickOpen onClose={() => setQuickOpen(null)} />}
      {quickOpen === "search" && <FindInFiles onClose={() => setQuickOpen(null)} />}
      {textDialog && <TextDialog d={textDialog} onClose={() => setTextDialog(null)} />}
      {newIdea && <IdeaDialog onClose={() => setNewIdea(false)} />}
      {!phone.on && prefs.pet !== false && <CornerPet app={quickApp} />}
      {barOn && <StatusBar />}
      {phone.on && <PhoneTabs pane={phone.pane} onNewTask={openCapture} />}
      <AgentCliUpdateCard />
      <HoverCard />
      <MarkupHost />
      <Notice />
      <MomentCard />
      <DaemonGate />
      <Welcome />
    </div>
  );
}
