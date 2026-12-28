import { treeName } from "../nebula/copies";
import { useEffect, useRef, useState } from "react";
import { runOnWorktree } from "../nebula/actions";
import { NoRunCommand, runTerminal, SETUP_RUN_PROMPT, startRun, stopRun } from "../nebula/runs";
import { liveUrls, localOnlyNote, localOnlyOn, portOf } from "../nebula/serving";
import { openDevServer, openExternal } from "../nebula/browser";
import { ContextMenu } from "./Menu";
import { writeProjectSetting } from "../nebula/settings";
import { flash, getState, setState, useAppState } from "../nebula/store";
import type { Worktree } from "../nebula/types";
import { Scrim } from "./Scrim";

export const openLink = openExternal;

/** A dev server's address: in the app's browser (or the system's, as
 *  Settings has it), and with ⌥ in the other. */
export const openServer = (e: React.MouseEvent, url: string, from?: string) => openDevServer(url, from, e.altKey);

/** Up, or up where only its own machine (pc) can reach it. */
function ServerDot({ localOn }: { localOn: string | null }) {
  return <span className={localOn ? "live-dot is-local-only" : "live-dot"} aria-hidden />;
}

export const pretty = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** Start a worktree's run command, asking how to when there isn't one. */
export function useStart(worktree: Worktree) {
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      await startRun(worktree.id);
      // The run terminal is in the store by the time StartRun is answered.
      const term = runTerminal(getState(), worktree.id);
      if (term) setState({ selectedSession: { Terminal: term.id } });
    } catch (e) {
      if (e instanceof NoRunCommand) setSetup(true);
      else flash(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, setup, setSetup, start };
}

/** The project header's Start/Stop for the main checkout. Where it's live
 *  shows on the main band's run line, right under it. */
export function ProjectRun({ worktree }: { worktree: Worktree }) {
  const state = useAppState();
  const live = runTerminal(state, worktree.id)?.alive;
  const { busy, setup, setSetup, start } = useStart(worktree);

  return (
    <div className="project-run">
      {live ? (
        <button className="btn" onClick={() => void stopRun(worktree.id).catch((e) => flash(String(e)))} title="Stop the run command">
          <StopGlyph /> Stop
        </button>
      ) : (
        <button className="btn" onClick={() => void start()} disabled={busy} title="Run the project's start command">
          <PlayGlyph /> {busy ? "Starting…" : "Start"}
        </button>
      )}
      {setup && <RunSetupDialog worktree={worktree} onClose={() => setSetup(false)} onSaved={() => void start()} />}
    </div>
  );
}

/** A band's run state: a ▶ in its actions, and a live line while it runs. */
export function BandRunButton({ worktree }: { worktree: Worktree }) {
  const state = useAppState();
  const term = runTerminal(state, worktree.id);
  const { busy, setup, setSetup, start } = useStart(worktree);
  if (term?.alive) return null;
  return (
    <>
      <button
        className="icon-btn"
        onClick={() => void start()}
        disabled={busy}
        title={`Start the project on ${treeName(worktree)}`}
        aria-label={`Start the project on ${treeName(worktree)}`}
      >
        <PlayGlyph />
      </button>
      {setup && <RunSetupDialog worktree={worktree} onClose={() => setSetup(false)} onSaved={() => void start()} />}
    </>
  );
}

export function BandRunLine({ worktree }: { worktree: Worktree }) {
  const state = useAppState();
  const term = runTerminal(state, worktree.id);
  if (!term?.alive) return null;
  const url = state.runUrls[term.id];
  const localOn = url ? localOnlyOn(state, term.id, url) : null;
  return (
    <>
      <p className="run-line">
        <ServerDot localOn={localOn} />
        <button className="link-btn run-name" onClick={() => setState({ selectedSession: { Terminal: term.id } })} title={term.run_command ?? ""}>
          Running
        </button>
        {url ? (
          <button className="link-btn" onClick={(e) => openServer(e, url)} title={`Open ${url} here (⌥-click: in your browser)`}>
            {pretty(url)} ↗
          </button>
        ) : (
          <span className="git-muted">waiting for an address…</span>
        )}
        <button className="link-btn run-stop" onClick={() => void stopRun(worktree.id).catch((e) => flash(String(e)))}>
          Stop
        </button>
      </p>
      {localOn && <p className="run-note">{localOnlyNote(localOn)}</p>}
    </>
  );
}

/** In a thread's top band: the dev servers it started itself, as its Browser
 *  tab (the newest; on while the browser shows) and the rest in a menu,
 *  greyed once nothing answers there. */
export function AgentServerLink({
  agentId,
  tab,
  onOpen,
  onPointerDown,
}: {
  agentId: string;
  tab: boolean;
  /** Before it opens in the app (not ⌥-click): where it should show. */
  onOpen?: () => void;
  onPointerDown?: (e: React.PointerEvent) => void;
}) {
  const state = useAppState();
  const rows = state.agentUrls[agentId] ?? [];
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  if (!rows.length) return null;
  const [first, ...rest] = rows;
  const localOn = first.live ? localOnlyOn(state, agentId, first.url) : null;
  return (
    <>
      <button
        className={`band-tab agent-server${first.live ? "" : " is-down"}${tab ? " is-on" : ""}`}
        aria-pressed={tab}
        onClick={(e) => {
          // It may still answer (a proxy on pc, say): say why if it doesn't.
          if (localOn) flash(localOnlyNote(localOn), 8000);
          if (!e.altKey) onOpen?.();
          openServer(e, first.url, agentId);
        }}
        onPointerDown={onPointerDown}
        title={
          localOn
            ? localOnlyNote(localOn)
            : first.live
              ? `Open ${pretty(first.url)}, where this task's dev server is, in the browser (⌥-click: in your own browser)`
              : `Nothing answers at ${pretty(first.url)} now. Open it anyway`
        }
      >
        {first.live ? <ServerDot localOn={localOn} /> : <span className="down-dot" aria-hidden />}
        Browser
      </button>
      {rest.length > 0 && (
        <button
          className="link-btn agent-server-more"
          aria-haspopup="menu"
          title="This task's other addresses"
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            setMenu({ x: b.left, y: b.bottom + 4 });
          }}
        >
          +{rest.length} <span aria-hidden>▾</span>
        </button>
      )}
      {menu && (
        <ContextMenu
          items={rows.map((r) => ({ label: r.live ? pretty(r.url) : `${pretty(r.url)} (stopped)`, run: () => openDevServer(r.url, agentId) }))}
          x={menu.x}
          y={menu.y}
          label="Addresses"
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/** On an agent's row: the port its newest dev server is up on, a click from
 *  open, and how many more are. The row is a button itself, so this is a
 *  span; the header's link is the one a keyboard reaches. */
export function AgentServerMark({ agentId }: { agentId: string }) {
  const state = useAppState();
  const urls = liveUrls(state, agentId);
  if (!urls.length) return null;
  const localOn = localOnlyOn(state, agentId, urls[0]);
  const open = urls.length > 1 ? `Open ${urls[0]} (also up: ${urls.slice(1).map(pretty).join(", ")})` : `Open ${urls[0]}`;
  return (
    <span
      className="row-mark row-server"
      title={localOn ? `${open}. ${localOnlyNote(localOn)}` : open}
      onClick={(e) => {
        e.stopPropagation();
        openServer(e, urls[0], agentId);
      }}
    >
      <ServerDot localOn={localOn} />:{portOf(urls[0])}
      {urls.length > 1 && <span className="row-server-more">+{urls.length - 1}</span>}
    </span>
  );
}

/** No run command anywhere: type one (saved as the project's Run command
 *  setting, which the TUI shares), or hand the question to an agent. */
export function RunSetupDialog({
  worktree,
  onClose,
  onSaved,
}: {
  worktree: Worktree;
  onClose: () => void;
  onSaved: () => void;
}) {
  const state = useAppState();
  const project = state.projects[worktree.project_id];
  const [cmd, setCmd] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!project) return null;
  const main =
    Object.values(state.worktrees).find((w) => w.project_id === project.id && w.is_main)?.id ?? worktree.id;

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="dialog dialog-narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="run-setup-title"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!cmd.trim() || busy) return;
          setBusy(true);
          try {
            await writeProjectSetting(project.repo_path, "run_command", cmd);
            onClose();
            onSaved();
          } catch (err) {
            flash(`Couldn't save: ${err instanceof Error ? err.message : String(err)}`);
            setBusy(false);
          }
        }}
      >
        <h2 id="run-setup-title">How does {project.name} start?</h2>
        <p className="dialog-body">
          There's no run command yet. Type the one you'd use in a terminal. It's saved as this
          project's Run command, which the TUI uses too.
        </p>
        <input
          ref={input}
          className="setting-input run-input"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          placeholder="npm run dev"
          spellCheck={false}
          aria-label="Run command"
        />
        <footer className="dialog-foot">
          <button
            type="button"
            className="link-btn hint"
            disabled={busy}
            onClick={async () => {
              onClose();
              try {
                await runOnWorktree(main, SETUP_RUN_PROMPT, `work out how ${project.name} starts`);
              } catch (err) {
                flash(err instanceof Error ? err.message : String(err));
              }
            }}
          >
            Ask an agent to work it out
          </button>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !cmd.trim()}>
            Save & start
          </button>
        </footer>
      </form>
    </Scrim>
  );
}

export function PlayGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden>
      <path d="M4.5 2.8v10.4L13 8 4.5 2.8Z" fill="currentColor" />
    </svg>
  );
}

export function StopGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden>
      <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  );
}
