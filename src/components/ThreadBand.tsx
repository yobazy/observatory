// A thread's top band: one 36px row over its terminal or Read view, level
// with the window's traffic lights and draggable where it's empty. Left to
// right: its plate, name and status; its views (Read, Terminal, Browser,
// Files); its actions; every live thread's plate; then splitting and the
// inspector's toggle. Read, Terminal and Browser open in the focused card
// (Canvas.tsx), or drag to a card's edge to put them beside it.
import { treeName } from "../nebula/copies";
import { archiveItem } from "../nebula/itemActions";
import { useRef, useState } from "react";
import { getState, flash, projectOfWorktree, setState, useAppState } from "../nebula/store";
import { request } from "../nebula/client";
import { attempt } from "../nebula/attempt";
import { RUNNING_LABEL, runningCommand } from "../nebula/shellruns";
import { agentSpec, harnessLabel, relativeTime, usualHarness } from "../nebula/status";
import { enqueue, isIdle } from "../nebula/queue";
import { addIdea } from "../nebula/ideas";
import { isChats } from "../nebula/chats";
import { moveThread } from "../nebula/moveThread";
import { afterClosing } from "../nebula/recentThreads";
import { labelTone, threadLabel, useStandings } from "../nebula/standingNow";
import { useVerdict } from "../nebula/verdicts";
import { useLanded } from "../nebula/prwatch";
import { openLeadChat, useIsLead } from "../nebula/leadCalls";
import type { Agent, TerminalTab } from "../nebula/types";
import { TextDialog, type TextDialogSpec } from "./Dialogs";
import { AgentServerLink } from "./Run";
import { AgentIcon } from "./AgentIcon";
import { ShelfPanel } from "./Files";
import { StageChip } from "./StageLine";
import { AgentDot } from "./StatusDot";
import { CareButton, PermissionChip } from "./Care";
import { ContextMeter } from "./HealthParts";
import { RenameableTitle } from "./RenameableTitle";
import { InspectorToggle } from "./Inspector";
import { toggleInspectorTab, useInspector } from "../nebula/inspectorStore";
import { ContextMenu, type MenuItem } from "./Menu";
import { startViewDrag } from "./cardDrag";
import { openView, splitAt, showing } from "../nebula/splitsStore";
import type { Edge } from "../nebula/splits";
import { BandMore, LivePlates } from "./TopBand";
import { MachineTag } from "./MachineTag";
import { ProjectIcon } from "./ProjectIcon";
import { showInList } from "./showInList";
import { NoteDialog, noteLabel } from "./BranchNote";
import { noteOf } from "../nebula/branchNotes";
import { READ_DETAILS, readDetailOf } from "../nebula/readDetail";
import { isActive, setThreadDetail, toggleActive } from "../nebula/organize";
import { ViewOffer } from "./ViewOffer";
import { askWorkspace, canLinkThread, workspaceFor } from "../nebula/workspaceStore";
import { useIsPhone } from "../web/phone";
import { PhoneTitle } from "../web/PhoneTitle";

export function ThreadBand({
  agent,
  tab,
  canRead,
  shown,
  onRead,
  onTerminal,
  onSplit,
}: {
  agent: Agent | undefined;
  tab: TerminalTab | undefined;
  canRead: boolean;
  /** Which of its views a card shows now. */
  shown: { read: boolean; terminal: boolean };
  onRead: () => void;
  onTerminal: () => void;
  /** Absent where there's one card at a time. */
  onSplit?: (edge: Edge) => void;
}) {
  const state = useAppState();
  const shellRun = !!agent && runningCommand(state, agent);
  useStandings();
  // What its last reply said about closing it.
  const verdict = useVerdict(agent);
  const landed = useLanded(agent ? state.worktrees[agent.worktree_id]?.path : undefined, verdict);
  // A lead's raw session (S29), opened from its chat: a way back to it.
  const lead = useIsLead(agent?.id);
  const [dialog, setDialog] = useState<TextDialogSpec | null>(null);
  const [noting, setNoting] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const [filesAt, setFilesAt] = useState<DOMRect | null>(null);
  const inspector = useInspector();
  const treeShown = inspector.open && inspector.tab === "files";
  const phone = useIsPhone();
  const session = agent ?? tab;
  if (!session) {
    return (
      <header className="pane-head top-band" data-tauri-drag-region>
        <span className="band-gap" data-tauri-drag-region />
        <LivePlates current={undefined} />
        <InspectorToggle />
      </header>
    );
  }
  const project = projectOfWorktree(state, session.worktree_id);
  const wt = state.worktrees[session.worktree_id];
  const where = project ? `${project.name}${wt && !wt.is_main ? ` on ${treeName(wt)}` : ""}` : "";
  // What the Read view's title block used to say, for the plate's tooltip.
  const about = agent
    ? [project?.name, wt && treeName(wt), harnessLabel(agent), relativeTime(agent.status_changed_at)].filter(Boolean).join(" · ")
    : where;
  const browsing = state.preview?.files[state.preview.active]?.kind === "web";
  const live = agent && !agent.archived;
  const restart = () => agent && void attempt(request("RestartAgent", { id: agent.id }));
  const archive = () => {
    if (!agent) return;
    void archiveItem(agent);
  };
  const move = () => agent && void attempt(moveThread(agent));
  // The Read view says these itself: its context and permissions under the
  // reply box, and what its last reply said about closing it.
  const saidBelow = shown.read && !phone;
  const ws = workspaceFor(state, agent);
  const shelved = (agent && state.shelf[agent.id]) ?? [];
  // How much of the work its Read view shows, for this thread only (S137).
  const detail = agent && canRead ? readDetailOf(state.prefs, agent.id) : null;
  // First, the thread's own mark and its place in the list, for one opened
  // from a search. The branch's note is always here too, with the Read view's detail and
  // Restart, which the band leaves to this menu; the rest is what a narrow
  // band drops.
  const more: MenuItem[] = [
    ...(live ? [{ label: isActive(state, agent) ? "Clear active mark" : "Mark active", keys: "⇧⌘A", run: () => void toggleActive(agent) }] : []),
    ...(live && project && !phone ? [{ label: "Show in the list", run: () => showInList(project.id, agent.id) }] : []),
    ...(live && canLinkThread(project) && !lead ? [{ label: ws ? `Workspace: ${ws.name}…` : "Add to a workspace…", run: () => askWorkspace({ kind: "pick", thread: agent.id }) }] : []),
    ...(live && project && !lead ? [{ label: "Move to project…", run: move }] : []),
    ...(shelved.length ? [{ label: `Files it showed (${shelved.length})…`, run: () => setFilesAt(actions.current?.getBoundingClientRect() ?? null) }] : []),
    ...(wt ? [{ label: noteLabel(noteOf(state.prefs, wt.path)), separated: !!live || shelved.length > 0, run: () => setNoting(true) }] : []),
    ...(agent && detail
      ? READ_DETAILS.map((d, i) => ({
          label: `${d.label} detail`,
          checked: detail === d.id,
          separated: i === 0 && !!wt,
          run: () => void setThreadDetail(agent.id, d.id),
        }))
      : []),
    ...(live
      ? [
          { label: "Restart", run: restart, separated: !!wt || !!detail },
          { label: "Archive", run: archive },
        ]
      : []),
  ];

  const openBrowser = () => {
    // "Beside" in Settings: a lone card splits for it, as the preview used to.
    if (state.prefs.previewPlacement === "beside" && onSplit && !showing("browser") && splitAt(null, "right", { view: "browser" })) return;
    openView("browser");
  };

  return (
    <header className="pane-head top-band thread-band" data-tauri-drag-region>
      <div className="pane-title" data-tauri-drag-region>
        {phone && agent ? (
          <PhoneTitle agent={agent} project={project} />
        ) : (
          <>
            {agent && (
              <span className="band-plate" title={about}>
                <AgentDot agent={agent} plate={<AgentIcon agent={agent} size={18} />} />
              </span>
            )}
            <RenameableTitle
              key={session.id}
              name={session.name}
              about={about}
              onRename={(name) =>
                agent ? request("RenameAgent", { id: agent.id, name }) : request("RenameTerminal", { id: tab!.id, name })
              }
            />
          </>
        )}
        <span className="pane-meta">
          {/* The first here is the last to go as the band narrows (styles.css). */}
          {agent && (
            <span className={`pill pill-${shellRun ? "running" : labelTone(agent)}`} title={agentSpec(agent)}>
              {shellRun ? RUNNING_LABEL : threadLabel(agent)}
            </span>
          )}
          {!agent && <span>Shell</span>}
          {agent && !phone && <StageChip key={agent.id} agent={agent} />}
          {/* In a workspace, the bar under this says both (WorkspaceBar.tsx). */}
          {project && !phone && !ws && (
            <button className="band-project" onClick={() => showInList(project.id, agent?.id)} title={`In ${where}. Show it in the list`}>
              <ProjectIcon project={project} size={14} />
              <span>{project.name}</span>
            </button>
          )}
          <MachineTag id={session.id} />
          {agent && harnessLabel(agent) !== usualHarness(state.agents) && (
            <span className="band-wide">{harnessLabel(agent)}</span>
          )}
          {agent && <CareButton agent={agent} />}
          {agent && !saidBelow && <ContextMeter agent={agent.id} />}
          {agent && !saidBelow && <PermissionChip agent={agent} />}
          {where && phone && (
            <span className="band-where" title={about}>
              {where}
            </span>
          )}
        </span>
      </div>

      {live && !phone && <ViewOffer agent={agent} onBrowser={openBrowser} />}
      <nav className="band-tabs" aria-label="Views">
        <div className="band-tab-pair" role="group" aria-label="Show the thread as">
          {canRead && (
            <button
              aria-pressed={shown.read}
              className={`band-tab${shown.read ? " is-on" : ""}`}
              onClick={onRead}
              onPointerDown={(e) => startViewDrag(e, "read", "Read")}
              title="Read the thread as a conversation. Drag it to a card's edge to put it beside"
            >
              Read
            </button>
          )}
          {!(agent?.archived && canRead) && <button
            aria-pressed={shown.terminal}
            className={`band-tab${shown.terminal ? " is-on" : ""}`}
            onClick={onTerminal}
            onPointerDown={(e) => startViewDrag(e, "terminal", "Terminal")}
            title="The thread's terminal. Drag it to a card's edge to put it beside"
          >
            Terminal
          </button>}
        </div>
        {agent && (
          <AgentServerLink
            agentId={agent.id}
            tab={browsing}
            onOpen={openBrowser}
            onPointerDown={(e) => startViewDrag(e, "browser", "Browser")}
          />
        )}
        <button
          className={`band-tab${treeShown ? " is-on" : ""}`}
          aria-pressed={treeShown}
          onClick={() => toggleInspectorTab("files")}
          title={`${treeShown ? "Hide" : "Show"} the checkout's files, in the inspector (⇧⌘E)`}
        >
          Files
        </button>
      </nav>

      <div className="pane-actions" ref={actions} data-tauri-drag-region>
        {lead && agent && (
          <button className="btn btn-sm btn-primary" onClick={() => openLeadChat(agent.id)} title="Back to the lead's chat">
            Chat
          </button>
        )}
        {live && (
          <>
            {verdict?.tone === "done" && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() => void archiveItem(agent, "Closed")}
                title={`Its last reply says “${verdict.text}”. Archives it; Undo brings it back.`}
              >
                Close thread
              </button>
            )}
            {verdict && verdict.tone !== "done" && !saidBelow && (
              <span
                className={`pane-verdict is-${verdict.tone}${landed ? " is-landed" : ""}`}
                title={landed ? `${verdict.text} (${landed} since)` : verdict.text}
              >
                {landed ? `${landed} since` : verdict.text}
              </span>
            )}
            <button
              className="btn btn-sm"
              onClick={() => setDialog(queueDialog(agent))}
              title={isIdle(agent) ? "Send a follow-up prompt" : "Queue a prompt to send when this turn ends"}
            >
              {isIdle(agent) ? "Follow up" : "Queue next"}
            </button>
            {isChats(project) && (
              <button className="btn btn-sm band-wide" onClick={move} title="Carry this chat on in one of your projects, with what was said">
                Move to project…
              </button>
            )}
            <button className="btn btn-sm btn-rare band-wide" onClick={archive}>
              Archive
            </button>
          </>
        )}
        {agent?.archived && (
          <button className="btn btn-sm" onClick={() => void attempt(request("UnarchiveAgent", { id: agent.id }))}>
            Restore
          </button>
        )}
        {tab && (
          <button
            className="btn btn-sm"
            onClick={() => {
              void attempt(request("CloseTerminal", { id: tab.id }));
              setState(afterClosing);
            }}
          >
            Close shell
          </button>
        )}
        <BandMore items={more} />
      </div>
      <LivePlates current={agent?.id} />
      {onSplit && <SplitButton onSplit={onSplit} />}
      <InspectorToggle />
      {dialog && <TextDialog d={dialog} onClose={() => setDialog(null)} />}
      {agent && filesAt && <ShelfPanel agent={agent} worktree={wt} items={shelved} anchor={filesAt} onClose={() => setFilesAt(null)} />}
      {noting && wt && <NoteDialog worktree={wt} onClose={() => setNoting(false)} />}
    </header>
  );
}

/** Beside the inspector's toggle: a new card to the right or below (⌘D, ⇧⌘D). */
function SplitButton({ onSplit }: { onSplit: (edge: Edge) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        className="icon-btn band-split"
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label="Split the pane"
        title="Split the pane (⌘D right, ⇧⌘D down)"
        onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setAt({ x: b.right - 170, y: b.bottom + 4 });
        }}
      >
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 3v10M8 8h6" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      </button>
      {at && (
        <ContextMenu
          items={[
            { label: "Split right", keys: "⌘D", run: () => onSplit("right") },
            { label: "Split down", keys: "⇧⌘D", run: () => onSplit("bottom") },
          ]}
          x={at.x}
          y={at.y}
          label="Split"
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}

function queueDialog(agent: Agent): TextDialogSpec {
  const idle = isIdle(agent);
  return {
    kind: "text",
    title: idle ? `Follow up with ${agent.name}` : `Queue a prompt for ${agent.name}`,
    label: "Prompt",
    initial: "",
    multiline: true,
    submit: idle ? "Send" : "Queue",
    note: idle ? undefined : "Sent by this app as soon as the current turn ends, while the app is open.",
    onSubmit: async (text) => {
      if ((await enqueue(agent, text)) === "queued") flash(`Queued for ${agent.name}`);
    },
    alt: {
      label: "Save for later",
      title: "Keep it in Ideas, under this project, instead of sending it",
      onSubmit: async (text) => {
        const repo = projectOfWorktree(getState(), agent.worktree_id)?.repo_path ?? null;
        if (await addIdea(text, repo, { kind: "thread", agent: agent.id })) flash("Saved to Ideas");
      },
    },
  };
}
