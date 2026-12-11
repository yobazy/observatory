// A thread's top band: one 36px row over its terminal or Read view, level
// with the window's traffic lights and draggable where it's empty. Left to
// right: its plate, name and status; its views (Read, Terminal, Browser,
// Files); its actions; every live thread's plate; then the inspector's toggle.
import { useState } from "react";
import { getState, flash, projectOfWorktree, setState, useAppState } from "../nebula/store";
import { request } from "../nebula/client";
import { RUNNING_LABEL, runningCommand } from "../nebula/shellruns";
import { agentSpec, harnessLabel, relativeTime, statusLabel, usualHarness } from "../nebula/status";
import { enqueue, isIdle } from "../nebula/queue";
import { addIdea } from "../nebula/ideas";
import { afterClosing } from "../nebula/recentThreads";
import { closeThread, useVerdict } from "../nebula/verdicts";
import { useLanded } from "../nebula/prwatch";
import { openLeadChat, useIsLead } from "../nebula/leadCalls";
import { BROWSER_PATH } from "../nebula/browser";
import type { Agent, TerminalTab } from "../nebula/types";
import { TextDialog, type TextDialogSpec } from "./Dialogs";
import { setTurnLineHidden, useTurnLineHidden } from "./TurnStrip";
import { AgentServerLink } from "./Run";
import { ThreadPlate } from "./Plate";
import { AgentDot } from "./StatusDot";
import { CareButton, PermissionChip } from "./Care";
import { RenameableTitle } from "./RenameableTitle";
import { InspectorToggle } from "./Inspector";
import { toggleInspectorTab, useInspector } from "../nebula/inspectorStore";
import type { MenuItem } from "./Menu";
import { BandMore, LivePlates } from "./TopBand";
import { MachineTag } from "./MachineTag";

export function ThreadBand({
  agent,
  tab,
  canRead,
  reading,
  onRead,
  onTerminal,
}: {
  agent: Agent | undefined;
  tab: TerminalTab | undefined;
  canRead: boolean;
  reading: boolean;
  onRead: () => void;
  onTerminal: () => void;
}) {
  const state = useAppState();
  const shellRun = !!agent && runningCommand(state, agent);
  // What its last reply said about closing it.
  const verdict = useVerdict(agent);
  const landed = useLanded(agent ? state.worktrees[agent.worktree_id]?.path : undefined, verdict);
  // A lead's raw session (S29), opened from its chat: a way back to it.
  const lead = useIsLead(agent?.id);
  const summaryHidden = useTurnLineHidden();
  const [dialog, setDialog] = useState<TextDialogSpec | null>(null);
  const inspector = useInspector();
  const treeShown = inspector.open && inspector.tab === "files";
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
  const where = project ? `${project.name}${wt && !wt.is_main ? ` on ${wt.branch}` : ""}` : "";
  // What the Read view's title block used to say, for the plate's tooltip.
  const about = agent
    ? [project?.name, wt?.branch, harnessLabel(agent), relativeTime(agent.status_changed_at)].filter(Boolean).join(" · ")
    : where;
  const browsing = state.preview?.files[state.preview.active]?.path === BROWSER_PATH;
  const live = agent && !agent.archived;
  const restart = () => agent && void request("RestartAgent", { id: agent.id });
  const archive = () => {
    if (!agent) return;
    void request("ArchiveAgent", { id: agent.id });
    setState(afterClosing);
  };
  // An archived thread keeps its turn summary, so it keeps the way to show it.
  const summaryOff = canRead && summaryHidden;
  const more: MenuItem[] = [
    ...(summaryOff ? [{ label: "Show the turn summary", run: () => setTurnLineHidden(false) }] : []),
    ...(live
      ? [
          { label: "Restart", run: restart, separated: summaryOff },
          { label: "Archive", run: archive },
        ]
      : []),
  ];

  return (
    <header className="pane-head top-band thread-band" data-tauri-drag-region>
      <div className="pane-title" data-tauri-drag-region>
        {agent && (
          <span className="band-plate" title={about}>
            <AgentDot agent={agent} plate={<ThreadPlate agent={agent} size={18} />} />
          </span>
        )}
        <RenameableTitle
          key={session.id}
          name={session.name}
          onRename={(name) =>
            agent ? request("RenameAgent", { id: agent.id, name }) : request("RenameTerminal", { id: tab!.id, name })
          }
        />
        <span className="pane-meta">
          {agent && (
            <span className={`pill pill-${shellRun ? "running" : agent.status}`} title={agentSpec(agent)}>
              {shellRun ? RUNNING_LABEL : statusLabel(agent)}
            </span>
          )}
          {!agent && <span>Shell</span>}
          <MachineTag id={session.id} />
          {agent && harnessLabel(agent) !== usualHarness(Object.values(state.agents)) && (
            <span className="band-wide">{harnessLabel(agent)}</span>
          )}
          {agent && <CareButton agent={agent} />}
          {agent && <PermissionChip agent={agent} />}
          {where && (
            <span className="band-where" title={about}>
              {where}
            </span>
          )}
        </span>
      </div>

      <nav className="band-tabs" aria-label="Views">
        <div className="band-tab-pair" role="radiogroup" aria-label="Show the thread as">
          {canRead && (
            <button role="radio" aria-checked={reading} className={`band-tab${reading ? " is-on" : ""}`} onClick={onRead} title="Read the thread as a conversation">
              Read
            </button>
          )}
          <button role="radio" aria-checked={!reading} className={`band-tab${reading ? "" : " is-on"}`} onClick={onTerminal}>
            Terminal
          </button>
        </div>
        {agent && <AgentServerLink agentId={agent.id} tab={browsing} />}
        <button
          className={`band-tab${treeShown ? " is-on" : ""}`}
          aria-pressed={treeShown}
          onClick={() => toggleInspectorTab("files")}
          title={`${treeShown ? "Hide" : "Show"} the checkout's files, in the inspector (⇧⌘E)`}
        >
          Files
        </button>
      </nav>

      <div className="pane-actions" data-tauri-drag-region>
        {lead && agent && (
          <button className="btn btn-sm btn-primary" onClick={() => openLeadChat(agent.id)} title="Back to the lead's chat">
            Chat
          </button>
        )}
        {summaryOff && (
          <button className="btn btn-sm btn-rare band-wide" onClick={() => setTurnLineHidden(false)} title="Show what the latest turn did, above the terminal">
            Summary
          </button>
        )}
        {live && (
          <>
            {verdict?.tone === "done" && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() => closeThread(agent)}
                title={`Its last reply says “${verdict.text}”. Archives it; Undo brings it back.`}
              >
                Close thread
              </button>
            )}
            {verdict && verdict.tone !== "done" && (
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
            <button className="btn btn-sm btn-rare band-wide" onClick={restart}>
              Restart
            </button>
            <button className="btn btn-sm btn-rare band-wide" onClick={archive}>
              Archive
            </button>
          </>
        )}
        {agent?.archived && (
          <button className="btn btn-sm" onClick={() => request("UnarchiveAgent", { id: agent.id })}>
            Restore
          </button>
        )}
        {tab && (
          <button
            className="btn btn-sm"
            onClick={() => {
              void request("CloseTerminal", { id: tab.id });
              setState(afterClosing);
            }}
          >
            Close shell
          </button>
        )}
        <span className="band-narrow">
          <BandMore items={more} />
        </span>
      </div>
      <LivePlates current={agent?.id} />
      <InspectorToggle />
      {dialog && <TextDialog d={dialog} onClose={() => setDialog(null)} />}
    </header>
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
