// A thread in a window of its own (threadWindows.ts, thread_window.rs): its
// pane as the main window shows it, with the inspector and the preview. The
// app's own work (the queue, notifications, leads, clean-up) stays in the
// main window, so none of App.tsx's runners are here: only what reads for
// this thread, and changes nothing. What the main window's work out, it
// sends (mainShows.ts); what only it has opens there (mainOnly.ts).
import { useEffect, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { textSizeKey, useMinuteClock } from "../appHooks";
import { isPreview, onAgentStatus, start } from "../nebula/client";
import { useFileDrop } from "../nebula/dropfiles";
import { refreshGit } from "../nebula/git";
import { useHealthWatch } from "../nebula/healthLoad";
import { startHubs } from "../nebula/hubs";
import { useProjectLogos } from "../nebula/icons";
import { toggleInspector, toggleInspectorTab } from "../nebula/inspectorStore";
import { allLanded } from "../nebula/landed";
import { useChatLead } from "../nebula/leadCalls";
import { hasRecord } from "../nebula/leadTell";
import { refreshRecord } from "../nebula/leadBook";
import { watchPressure } from "../nebula/machineLoadWatch";
import { OWN_THREAD } from "../nebula/ownThread";
import { besideThread, usePreviewEvents } from "../nebula/preview";
import { refreshPrs } from "../nebula/prs";
import { useRunWatch, useServingWatch } from "../nebula/runs";
import { useShelf } from "../nebula/shelf";
import { getState, useAppState } from "../nebula/store";
import { useTheme } from "../nebula/theme";
import { useWaitWatch } from "../nebula/waitWatch";
import { followMainWindow, useMainWindow } from "../nebula/threadWindows";
import { NARROW_BELOW } from "./Canvas";
import { DaemonGate } from "./DaemonGate";
import { HoverCard } from "./FileHoverCard";
import { InspectorHost, useInspectorBeside } from "./Inspector";
import { newTask } from "./Marks";
import { MarkupHost } from "./Markup";
import { Notice } from "./Notice";
import { useWorkspaceDock } from "../nebula/workspaceDock";
import { PreviewHost, usePreviewSlot } from "./PreviewHost";
import { ProjectChat } from "./ProjectChat";
import { useWindowWidth } from "./Resizer";
import { TerminalPane } from "./TerminalPane";
import { WorkspaceDialogs } from "./WorkspaceDialogs";
import "./threadTabs.css";

/** Room for the traffic lights, which lie over the band's left end. */
const LIGHTS = "var(--lights-past-edge, 66px)";

/** Keep the thread's own checkout current; the main window has the rest. */
function useOwnCheckout(worktree: string | undefined) {
  useEffect(() => {
    if (!worktree) return;
    const look = () => {
      if (document.hidden) return;
      void refreshGit([worktree]);
      void refreshPrs([worktree], 60_000);
    };
    look();
    const t = setInterval(look, 10_000);
    window.addEventListener("focus", look);
    const off = onAgentStatus((a) => a.worktree_id === worktree && look());
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", look);
      off();
    };
  }, [worktree]);
}

/** A lead's record (what's held for it, what it asked) as the main window has
 *  it: read again as it's kept there. */
function useLeadRecord(lead: string | undefined) {
  useEffect(() => {
    if (!lead) return;
    const read = () => void (hasRecord(lead) && refreshRecord(lead));
    read();
    const t = setInterval(read, 10_000);
    return () => clearInterval(t);
  }, [lead]);
}

/** Its thread put away or gone, the window goes too. */
function useCloseWithThread() {
  const state = useAppState();
  const thread = OWN_THREAD ? state.agents[OWN_THREAD] : undefined;
  const gone = thread ? thread.archived : allLanded(state);
  // One already archived when it opened is here to be read.
  const lived = useRef(false);
  if (thread && !thread.archived) lived.current = true;
  useEffect(() => {
    if (!gone || !lived.current) return;
    if (isPreview()) window.close();
    else void getCurrentWindow().close();
  }, [gone]);
}

export function ThreadWindow() {
  useEffect(() => {
    followMainWindow();
    void start();
    startHubs();
    watchPressure();
  }, []);
  useTheme();
  useMainWindow();
  useMinuteClock();
  usePreviewEvents();
  useShelf();
  useFileDrop();
  useHealthWatch();
  useRunWatch();
  useServingWatch();
  useProjectLogos();
  // The browser preview has no main window to say which waits are real.
  useWaitWatch(isPreview());
  useCloseWithThread();
  const state = useAppState();
  const { preview, prefs, selectedSession: sel } = state;
  const agent = sel && "Agent" in sel ? state.agents[sel.Agent] : undefined;
  useOwnCheckout(agent?.worktree_id);
  const name = agent?.name;
  useEffect(() => {
    if (!name) return;
    document.title = name;
    if (!isPreview()) void getCurrentWindow().setTitle(name).catch(() => {});
  }, [name]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      if (e.code === "KeyI" && e.altKey && !e.shiftKey) toggleInspector();
      else if (e.code === "KeyE" && e.shiftKey && !e.altKey) toggleInspectorTab("files");
      else if (!textSizeKey(e)) return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const chatLead = useChatLead();
  useLeadRecord(chatLead?.agentId);
  const width = useWindowWidth();
  const slot = usePreviewSlot();
  const dock = useWorkspaceDock(!slot && !chatLead);
  const beside = dock ? dock !== "away" : !slot && besideThread(preview, prefs.previewPlacement);
  const inspector = useInspectorBeside(width, width, !chatLead);
  return (
    <div className="app is-thread-window" style={{ "--reveal-pad": LIGHTS, "--lights-pad": LIGHTS } as React.CSSProperties}>
      <div data-workspace-preview={dock ?? undefined} className={`column column-terminal${beside ? " has-preview-beside" : ""}${inspector ? " has-inspector" : ""}`}>
        {agent ? (
          <>
            {chatLead ? <ProjectChat lead={chatLead} /> : <TerminalPane onNewTask={newTask} narrow={width < NARROW_BELOW} />}
            {!chatLead && <InspectorHost paneWidth={width} windowWidth={width} phone={false} />}
            <PreviewHost docked={!!dock} />
          </>
        ) : (
          <div className="thread-window-note" data-tauri-drag-region>
            {allLanded(getState()) ? "This thread is gone." : "Opening the thread…"}
          </div>
        )}
      </div>
      <HoverCard />
      <MarkupHost />
      <WorkspaceDialogs />
      <Notice />
      <DaemonGate />
    </div>
  );
}
