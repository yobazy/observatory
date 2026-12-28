// The app rail: a 40px column of icons at the window's left edge, one per
// page, below the traffic lights. Threads, Inbox and Chats pick what the list
// beside it shows; the rest open their page over the threads, and a second
// click closes it. Settings sits at the bottom. On the phone it lies along the
// bottom of the list instead, as a row that scrolls sideways.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/renderer/src/components/app-rail/app-rail-layout.ts
import { oneEach } from "../nebula/itemsNow";
import { chatsIn } from "../nebula/chats";
import { setState, useAppState } from "../nebula/store";
import { offWords, useWaitingNow } from "../nebula/laterStore";
import { useLaterBack } from "../nebula/laterStore";
import { useAskingYou } from "./useAskingYou";
import { usePipelineFailures } from "../nebula/pipelineFailuresLoad";
import { useBatches } from "../nebula/batch";
import { dirtyWorktrees } from "../nebula/uncommitted";
import { useSidebarPrefs, type ListPage } from "../nebula/sidebarLayout";
import { ActivityGlyph } from "./Activity";
import { AutomationsRailButton } from "./Automations";
import { PipelinesRailButton } from "./Pipelines";
import { ForkGlyph } from "./Inbox";
import { IdeasRailButton } from "./Ideas";
import { MatrixRailButton } from "./Matrix";
import { StagesRailButton } from "./Stages";
import { ThreadsRailButton } from "./ThreadsPage";
import { RailButton } from "./RailButton";
import { BoardGlyph, GearGlyph, ListGlyph } from "./SidebarParts";
import { BranchGlyph } from "./Uncommitted";
import { UsageRailButton } from "./Usage";

export function AppRail({
  bar = false,
  listShown,
  onPage,
  mapOn,
  onMap,
  onDispatch,
}: {
  /** The phone's row along the bottom of the list, rather than a column. */
  bar?: boolean;
  listShown: boolean;
  onPage: (page: ListPage) => void;
  mapOn: boolean;
  onMap: () => void;
  onDispatch: () => void;
}) {
  const state = useAppState();
  const view = state.view;
  const prefs = useSidebarPrefs();
  // Beside Decisions the list is the Inbox (Sidebar.tsx).
  const page = view === "inbox" && !bar ? "inbox" : prefs.page;
  // Prompts only: a question an old reply left open would keep it lit for good.
  const you = useAskingYou();
  const waiting = oneEach(state, you.threads.filter((a) => a.status === "needs_feedback")).length;
  const failing = usePipelineFailures().rows.length;
  const asking = you.leads.length;
  const { now, off } = useWaitingNow();
  const decisions = now?.length ?? 0;
  useLaterBack();
  const newChats = chatsIn(state).some((c) => c.unseen || c.status === "needs_feedback");
  const boardOn = useBatches().some((b) => !b.dismissed) || view === "dispatch";
  const dirty = dirtyWorktrees(state);
  const files = dirty.reduce((n, d) => n + d.files, 0);
  const toggle = (v: typeof view) => setState((s) => ({ view: s.view === v ? "sessions" : v }));
  return (
    <nav className={`app-rail${bar ? " is-bar" : ""}`} aria-label="Pages" data-tauri-drag-region>
      <div className="rail-group">
        {!bar && (
          <RailButton label="Home" keys="⇧⌘H" aria="Shift+Meta+H" detail="Say what needs doing. It finds the project and starts it." on={view === "home"} onClick={() => toggle("home")}>
            <HomeGlyph />
          </RailButton>
        )}
        <RailButton
          label="Threads"
          keys="⇧⌘S"
          aria="Shift+Meta+S"
          detail="Your projects and their threads. ⇧⌘S switches to the Inbox, ⌘B hides the list."
          on={listShown && page === "threads"}
          onClick={() => onPage("threads")}
        >
          <ThreadsGlyph />
        </RailButton>
        <RailButton
          label="Inbox"
          keys="⇧⌘S"
          aria="Shift+Meta+S"
          detail={`${waiting ? `${waiting} at a prompt. ` : ""}${asking ? `${asking} ${asking === 1 ? "lead" : "leads"} asking you. ` : ""}${failing ? `${failing} ${failing === 1 ? "pipeline" : "pipelines"} failing. ` : ""}Asking you something, finished while you were away, follow up and failed pipelines, in one feed. ⌘J opens the next one waiting, ⌥⌘J answers them one card at a time.`}
          on={listShown && page === "inbox"}
          onClick={() => onPage("inbox")}
          count={waiting + failing + asking}
        >
          <InboxGlyph />
        </RailButton>
        <RailButton
          label="Chats"
          detail="Talk that belongs to no project: think out loud, and turn it into a task when it's ready."
          on={listShown && page === "chats"}
          onClick={() => onPage("chats")}
          dot={newChats ? "warn" : null}
        >
          <ChatsGlyph />
        </RailButton>
        {/* Elsewhere they're the Inbox's, with the status bar's count and ⌥⌘J. */}
        {bar && (
          <RailButton
            label="Decisions"
            keys="⌥⌘J"
            aria="Alt+Meta+J"
            detail={`${decisions ? `${decisions} waiting. ` : ""}${offWords(off.length)}Every open question in one place, to answer one card at a time.`}
            on={view === "inbox"}
            onClick={() => toggle("inbox")}
            dot={decisions ? "hot" : null}
          >
            <ForkGlyph />
          </RailButton>
        )}
        <ThreadsRailButton />
        <span className="rail-sep" aria-hidden />
        {!bar && (
          <RailButton
            label="Map"
            keys="⇧⌘G"
            aria="Shift+Meta+G"
            detail="Every project and its threads, as a map."
            on={mapOn && view === "sessions"}
            onClick={onMap}
          >
            <MapGlyph />
          </RailButton>
        )}
        <RailButton label="Dispatch" keys="⇧⌘N" aria="Shift+Meta+N" detail="Your to-do list, routed to projects." on={false} onClick={onDispatch}>
          <ListGlyph />
        </RailButton>
        {boardOn && (
          <RailButton label="Dispatch board" detail="Every dispatched task." on={view === "dispatch"} onClick={() => toggle("dispatch")}>
            <BoardGlyph />
          </RailButton>
        )}
        <IdeasRailButton />
        <MatrixRailButton />
        <StagesRailButton />
        <RailButton
          label="Uncommitted"
          detail={files ? `${files} ${files === 1 ? "file" : "files"} on ${dirty.length} ${dirty.length === 1 ? "branch" : "branches"}, by the thread that left them.` : "Nothing uncommitted."}
          on={view === "uncommitted"}
          onClick={() => toggle("uncommitted")}
        >
          <BranchGlyph />
        </RailButton>
        <span className="rail-sep" aria-hidden />
        <RailButton label="Activity" keys="⌥⌘U" aria="Alt+Meta+U" detail="What's running in your projects, and the CPU and memory it takes." on={view === "activity"} onClick={() => toggle("activity")}>
          <ActivityGlyph />
        </RailButton>
        <AutomationsRailButton />
        <PipelinesRailButton />
        <UsageRailButton />
      </div>
      <div className="rail-group rail-foot">
        <RailButton label="Settings" keys="⌘," aria="Meta+Comma" on={view === "settings"} onClick={() => toggle("settings")}>
          <GearGlyph />
        </RailButton>
      </div>
    </nav>
  );
}

/** A house: Home. */
function HomeGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M2.5 7.4 8 2.6l5.5 4.8M4 6.4v6.1a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V6.4M6.7 13.5V9.8h2.6v3.7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Rows of a list: Threads. */
function ThreadsGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M5.5 4h8M5.5 8h8M5.5 12h8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="2.75" cy="4" r="1" fill="currentColor" />
      <circle cx="2.75" cy="8" r="1" fill="currentColor" />
      <circle cx="2.75" cy="12" r="1" fill="currentColor" />
    </svg>
  );
}

/** A tray: the Inbox. */
function InboxGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M2 9.5 3.8 3.4a1 1 0 0 1 1-.7h6.4a1 1 0 0 1 1 .7L14 9.5v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 9.5h3.2l.8 1.6h4l.8-1.6H14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A speech bubble: Chats. */
function ChatsGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M3.6 2.8h8.8a1.3 1.3 0 0 1 1.3 1.3v5.6a1.3 1.3 0 0 1-1.3 1.3H7.6l-3 2.5V11h-1a1.3 1.3 0 0 1-1.3-1.3V4.1a1.3 1.3 0 0 1 1.3-1.3z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/** A body and its orbit: the Map. */
function MapGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <ellipse cx="8" cy="8" rx="6.2" ry="3.4" fill="none" stroke="currentColor" strokeWidth="1.2" transform="rotate(-25 8 8)" />
      <circle cx="13.4" cy="5.4" r="1" fill="currentColor" />
    </svg>
  );
}
