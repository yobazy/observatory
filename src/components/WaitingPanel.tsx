// Another thread's prompt, answered over the thread you're in (S208): one at
// a time, in the corner over its reply box, with what it asks in full. It
// takes no focus and no keys, and the thread's own prompt comes first.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useWaitingNow } from "../nebula/laterStore";
import { OWN_THREAD } from "../nebula/ownThread";
import { cardsOf } from "../nebula/splits";
import { useArrangement } from "../nebula/splitsStore";
import { projectOfWorktree, useAppState, waitingAgents } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { askUp, promptId } from "../nebula/waitingPanel";
import { ago } from "../nebula/mainSync";
import { QuickAnswer } from "./QuickAnswer";
import { useNow } from "./reader/useNow";
import { selectAgent } from "./Sidebar";
import { useBoardUp } from "./fluidPull";
import { useExit, type ExitSpec } from "./useExit";
import "./waitingPanel.css";

/** How long a question is up before its choices take a click: one meant for
 *  what was there before mustn't answer it. */
const SETTLE_MS = 600;
/** Clear of the thread's own reply box, and of a terminal's prompt line. */
const GAP = 10;
const TERMINAL_FOOT = 104;
const EXIT: ExitSpec = { parts: [{ to: { opacity: 0, transform: "translateY(var(--rise-panel))" } }] };

export function WaitingPanel() {
  const state = useAppState();
  const { arr } = useArrangement();
  // The board has everything that waits on you.
  const board = useBoardUp();
  const { off } = useWaitingNow();
  const [aside, setAside] = useState<ReadonlySet<string>>(new Set());
  const up = useRef<string | null>(null);
  const sel = state.selectedSession;
  const open = sel && "Agent" in sel ? sel.Agent : null;
  const seen = useMemo(() => new Set([open, ...cardsOf(arr.root).map((c) => c.thread)].filter((x): x is string => !!x)), [open, arr]);
  const waiting = waitingAgents(state).filter((a) => !off.some((w) => w.agent.id === a.id));
  const { now, next } = askUp(waiting, seen, aside, up.current);
  // One question at a time: the open thread's own goes first.
  const own = !!open && state.agents[open]?.status === "needs_feedback";
  const show = !OWN_THREAD && !board && !own && state.view === "sessions" && state.prefs.waitingPanel !== false ? now : null;
  up.current = show && promptId(show);
  if (!show) return null;
  return <Asking key="asking" agent={show} next={next} onAside={() => setAside((s) => new Set(s).add(promptId(show)))} />;
}

function Asking({ agent, next, onAside }: { agent: Agent; next: Agent[]; onAside: () => void }) {
  const state = useAppState();
  const box = useRef<HTMLElement>(null);
  const [ask, setAsk] = useState("");
  const asking = `${promptId(agent)}|${ask}`;
  const [settled, setSettled] = useState("");
  const now = useNow();
  useExit(box, "waiting-panel", EXIT);
  useOverReplyBox(box);
  useEffect(() => {
    const t = setTimeout(() => setSettled(asking), SETTLE_MS);
    return () => clearTimeout(t);
  }, [asking]);
  const project = (a: Agent) => projectOfWorktree(state, a.worktree_id)?.name;
  const openIt = () => selectAgent(agent);
  return (
    <section className="waiting-panel" ref={box} aria-label="Waiting on you in another thread">
      <header className="waiting-head">
        <i className="waiting-dot" aria-hidden />
        <button className="waiting-name" onClick={openIt} title={`Open ${agent.name}`}>
          {agent.name}
        </button>
        <span className="waiting-where">
          {project(agent)} · {ago(agent.status_changed_at, now)}
        </span>
        <button className="link-btn waiting-aside" onClick={onAside} title="Puts it away here. It still waits in the Inbox and Decisions.">
          Not now
        </button>
      </header>
      <div className="waiting-ask" inert={settled !== asking}>
        <QuickAnswer key={promptId(agent)} agent={agent} onOpen={openIt} onAsk={setAsk} />
      </div>
      {next.length > 0 && (
        <footer className="waiting-next">
          Next: <b>{next[0].name}</b> {project(next[0])}
          {next.length > 1 && <span>+{next.length - 1} more</span>}
        </footer>
      )}
    </section>
  );
}

/** Keeps `box` over the reply box it would cover, as that grows, comes and goes. */
function useOverReplyBox(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = box.current;
    const column = el?.parentElement;
    if (!el || !column) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const mine = el.getBoundingClientRect();
      const all = column.getBoundingClientRect();
      const tops = [...column.querySelectorAll(".rd-compose, .chat-compose")]
        .map((c) => c.getBoundingClientRect())
        .filter((r) => r.height && r.right > mine.left && r.left < mine.right)
        .map((r) => all.bottom - r.top + GAP);
      const foot = `${Math.round(tops.length ? Math.max(...tops) : TERMINAL_FOOT)}px`;
      if (el.style.getPropertyValue("--foot") !== foot) el.style.setProperty("--foot", foot);
    };
    const soon = () => (frame ||= requestAnimationFrame(place));
    place();
    const sizes = new ResizeObserver(soon);
    sizes.observe(column);
    // A thread opened, its view switched, a line typed in its box.
    const parts = new MutationObserver(soon);
    parts.observe(column, { childList: true, subtree: true });
    column.addEventListener("input", soon);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      parts.disconnect();
      column.removeEventListener("input", soon);
    };
  }, [box]);
}
