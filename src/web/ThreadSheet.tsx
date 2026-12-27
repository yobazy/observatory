// A thread's actions on the phone (S53): ⋯ at the right of an open thread's
// top bar opens a sheet (Sheet.tsx) with its quick commands, its changes,
// its files, its pull request, the Read view or the terminal, a link to it,
// and Stop. Each is what the desktop already does; only the way in is new.
// It also takes over the band's own "…" (the files it showed, Restart,
// Archive), which the phone hides.
import { archiveItem } from "../nebula/itemActions";
import { useEffect, useRef, useState } from "react";
import { flash, useAppState } from "../nebula/store";
import { request } from "../nebula/client";
import { stopTurn } from "../nebula/actions";
import { openReview } from "../nebula/diff";
import { usePaneMode, useStandIn } from "../nebula/pane";
import { quickDetail } from "../nebula/quickCommands";
import { openQuickSettings, runQuick, useQuickFor } from "../nebula/quickRun";
import type { Agent } from "../nebula/types";
import { ShelfPanel } from "../components/Files";
import { hasLog } from "../components/TurnStrip";
import { showInspectorTab } from "../nebula/inspectorStore";
import { openLink } from "../components/Run";
import { Sheet, SheetRow } from "./Sheet";
import { copyThreadLink } from "./threadLink";
import { NextNeedingYou } from "./GoTo";

let openSheet: (() => void) | null = null;

/** Opens the open thread's actions, as ⋯ does. */
export function openThreadSheet() {
  openSheet?.();
}

/** ⋯ beside an open thread's name, when the thread is an agent's. */
export function ThreadMore() {
  const state = useAppState();
  const sel = state.selectedSession;
  const agent = sel && "Agent" in sel ? state.agents[sel.Agent] : undefined;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The files a thread showed, open under ⋯: whose, and where.
  const [files, setFiles] = useState<{ of: string; at: DOMRect } | null>(null);
  // The thread's name in the header opens it too (PhoneTitle.tsx).
  useEffect(() => {
    openSheet = () => setOpen(true);
    return () => void (openSheet = null);
  }, []);
  if (!agent || state.view !== "sessions") return null;
  return (
    <div className="phone-more">
      <NextNeedingYou />
      <button
        ref={button}
        type="button"
        className="phone-more-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${agent.name}: actions`}
        title="Actions"
        onClick={() => setOpen(true)}
      >
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
          <circle cx="5" cy="11" r="1.8" fill="currentColor" />
          <circle cx="11" cy="11" r="1.8" fill="currentColor" />
          <circle cx="17" cy="11" r="1.8" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <ThreadSheet
          key={agent.id}
          agent={agent}
          onClose={() => setOpen(false)}
          onFiles={() => button.current && setFiles({ of: agent.id, at: button.current.getBoundingClientRect() })}
        />
      )}
      {files?.of === agent.id && (
        <ShelfPanel agent={agent} worktree={state.worktrees[agent.worktree_id]} items={state.shelf[agent.id] ?? []} anchor={files.at} onClose={() => setFiles(null)} />
      )}
    </div>
  );
}

function ThreadSheet({ agent, onClose, onFiles }: { agent: Agent; onClose: () => void; onFiles: () => void }) {
  const state = useAppState();
  const [page, setPage] = useState<"main" | "quick">("main");
  const ref = { Agent: agent.id };
  const { project, every } = useQuickFor(ref);
  const quick = [...project, ...every];
  const [mode, setMode] = usePaneMode();
  const standIn = useStandIn(agent.id);
  const canRead = hasLog(agent) || !!standIn;
  const reading = canRead && mode === "read";
  const wt = state.worktrees[agent.worktree_id];
  const pr = state.prs[agent.worktree_id];
  const live = !agent.archived;
  const shown = state.shelf[agent.id]?.length ?? 0;

  return (
    <Sheet label={`${agent.name} actions`} title={page === "quick" ? "Quick commands" : agent.name} onClose={onClose}>
      {() => {
        // Close at once, then act: what it opens comes up in the sheet's place.
        const pick = (run: () => void) => () => {
          onClose();
          run();
        };
        if (page === "quick")
          return (
            <div role="menu" aria-label="Quick commands">
              <div className="sheet-group">
                <SheetRow onPick={() => setPage("main")}>‹ Back</SheetRow>
              </div>
              {quick.length > 0 && (
                <div className="sheet-group">
                  {quick.map((c) => (
                    <SheetRow key={c.id} sub={quickDetail(c) === c.name ? undefined : quickDetail(c)} onPick={pick(() => void runQuick(c, ref))}>
                      {c.name}
                    </SheetRow>
                  ))}
                </div>
              )}
              <div className="sheet-group">
                <SheetRow onPick={pick(() => openQuickSettings())}>Edit quick commands…</SheetRow>
              </div>
            </div>
          );
        return (
          <div role="menu" aria-label={`${agent.name} actions`}>
            <div className="sheet-group">
              {live && (
                <SheetRow chevron detail={quick.length || undefined} onPick={() => setPage("quick")}>
                  Quick commands
                </SheetRow>
              )}
              {wt && <SheetRow onPick={pick(() => openReview(wt.id, agent.id))}>Changes</SheetRow>}
              <SheetRow onPick={pick(() => showInspectorTab("files"))}>Files</SheetRow>
              {shown > 0 && (
                <SheetRow detail={shown} onPick={pick(onFiles)}>
                  Files it showed
                </SheetRow>
              )}
              {pr?.kind === "found" && (
                <SheetRow detail={`#${pr.pr.number}`} onPick={pick(() => void openLink(pr.pr.url))}>
                  Pull request
                </SheetRow>
              )}
              {canRead && (
                <SheetRow onPick={pick(() => setMode(reading ? "terminal" : "read"))}>
                  {reading ? "Terminal" : "Read view"}
                </SheetRow>
              )}
              <SheetRow
                onPick={pick(() => void copyThreadLink(agent))}
              >
                Copy link
              </SheetRow>
            </div>
            {live && (
              <div className="sheet-group">
                <SheetRow onPick={pick(() => void request("RestartAgent", { id: agent.id }))}>Restart</SheetRow>
                <SheetRow
                  onPick={pick(() => {
                    void archiveItem(agent);
                  })}
                >
                  Archive
                </SheetRow>
              </div>
            )}
            {live && agent.status === "running" && (
              <div className="sheet-group">
                <SheetRow
                  destructive
                  onPick={pick(() =>
                    stopTurn(agent).then(
                      () => flash(`Stopped ${agent.name}`, 1500),
                      () => flash(`Couldn't stop ${agent.name}`, 4000),
                    ),
                  )}
                >
                  Stop
                </SheetRow>
              </div>
            )}
          </div>
        );
      }}
    </Sheet>
  );
}
