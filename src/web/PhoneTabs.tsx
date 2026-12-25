// The phone's home (S51): a tab bar along the bottom for Threads, Waiting,
// Usage and Settings, over the one-column layout (phone.tsx). Threads is the
// thread list as it was; Waiting lists only the threads waiting on you, at
// a prompt or with a question in their reply, across projects; Usage and Settings are the app's own views. The bar
// hides while a thread is open and while the keyboard is up. Pull down on
// Threads or Waiting to connect afresh. Only the web build at phone width
// mounts this. Waiting lists the serve's failing n8n pipelines too (S148).
import { useWaiting } from "../nebula/decisions";
import { replyAsks } from "../nebula/inboxAnswers";
import { oneEach } from "../nebula/itemsNow";
import { useEffect, useMemo, useRef, useState } from "react";
import { setState, useAppState, waitingAgents } from "../nebula/store";
import { refreshNow } from "../nebula/client";
import { findQuestion, lastRows, readScreen } from "../nebula/screen";
import type { Agent } from "../nebula/types";
import { SideThreadRow } from "../components/SideThreadRow";
import { PipelineFailures } from "../components/PipelineFailureRow";
import { usePipelineFailures } from "../nebula/pipelineFailuresLoad";
import { useN8n } from "../nebula/n8nLoad";
import type { PhonePane } from "./phone";
import "./tabs.css";

export type PhoneTab = "threads" | "waiting" | "usage" | "settings";

const TABS: { id: PhoneTab; label: string }[] = [
  { id: "threads", label: "Threads" },
  { id: "waiting", label: "Waiting" },
  { id: "usage", label: "Usage" },
  { id: "settings", label: "Settings" },
];

/** A pull this far (after damping) refreshes when let go. */
const PULL_PX = 64;
const PULL_MAX = 96;
/** How often the Waiting tab reads each thread's screen for its question. */
const QUESTION_MS = 4_000;

export function PhoneTabs({ pane, onNewTask }: { pane: PhonePane; onNewTask: () => void }) {
  const state = useAppState();
  // Threads or Waiting: what the list pane shows under the bar.
  const [list, setList] = useState<"threads" | "waiting">("threads");
  const tab: PhoneTab | null =
    state.view === "usage" ? "usage" : state.view === "settings" ? "settings" : state.view === "sessions" ? list : null;
  const keyboard = useKeyboardUp();
  const shown = pane === "list" && tab !== null && !keyboard;
  // Decisions' list has what a finished thread's reply asks.
  const found = useWaiting();
  const waiting = useMemo(() => {
    const all = new Map([...waitingAgents(state), ...(found ?? []).map((w) => state.agents[w.agent.id] ?? w.agent)].map((a) => [a.id, a]));
    return oneEach(state, [...all.values()]).sort((a, b) => b.status_changed_at - a.status_changed_at);
  }, [state, found]);
  const pipes = usePipelineFailures();
  const badge = waiting.length + pipes.rows.length;

  // The bar takes a row of the app's grid while it shows (tabs.css).
  useEffect(() => {
    document.documentElement.classList.toggle("phone-tabs-on", shown);
    return () => document.documentElement.classList.remove("phone-tabs-on");
  }, [shown]);

  const listShown = pane === "list" && state.view === "sessions";
  const pull = usePullToRefresh(listShown);

  const pick = (t: PhoneTab) => {
    if (t === "usage" || t === "settings") return setState({ view: t });
    setList(t);
    if (state.view !== "sessions") setState({ view: "sessions" });
    // Tapping the lit tab again goes back to the top, as iOS does.
    else if (t === tab) document.querySelector(t === "waiting" ? ".phone-waiting-list" : ".column-sidebar .sidebar-scroll")?.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <>
      {listShown && list === "waiting" && <WaitingScreen agents={waiting} />}
      {pull.at > 0 || pull.busy ? (
        <div className={`phone-pull${pull.busy ? " is-busy" : ""}`} style={{ translate: `-50% ${pull.busy ? PULL_PX : pull.at}px` }} aria-hidden>
          <svg width="18" height="18" viewBox="0 0 18 18" style={pull.busy ? undefined : { rotate: `${(pull.at / PULL_PX) * 270}deg` }}>
            <path d="M15 9a6 6 0 1 1-1.8-4.3M15 2.5v3.8h-3.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      ) : null}
      {shown && list === "threads" && tab === "threads" && (
        <button type="button" className="phone-fab" onClick={onNewTask} aria-label="New task">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
            <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          New task
        </button>
      )}
      {shown && (
        <nav className="phone-tabs" aria-label="Home">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`phone-tab${t.id === tab ? " is-on" : ""}`}
              aria-current={t.id === tab ? "page" : undefined}
              onClick={() => pick(t.id)}
            >
              <span className="phone-tab-icon">
                <TabGlyph tab={t.id} />
                {t.id === "waiting" && badge > 0 && (
                  <span className="phone-tab-badge" aria-label={`${badge} waiting`}>
                    {badge}
                  </span>
                )}
              </span>
              <span className="phone-tab-label">{t.label}</span>
            </button>
          ))}
        </nav>
      )}
    </>
  );
}

/** The threads waiting on you, newest first, each with the question on its
 *  screen. A tap opens it (phone.tsx opens any `[data-agent]` row), and back
 *  comes here again. */
function WaitingScreen({ agents }: { agents: Agent[] }) {
  const screens = useQuestions(agents);
  const inReply = new Map((useWaiting() ?? []).filter((w) => !w.prompt).map((w) => [w.agent.id, replyAsks(w)]));
  const pipes = usePipelineFailures();
  const n8n = useN8n();
  const asked = (a: Agent) => (a.status === "needs_feedback" ? screens[a.id] : inReply.get(a.id));
  return (
    <section className="phone-waiting" aria-label="Waiting on you">
      <header className="phone-screen-head">
        <h1>Waiting</h1>
        {n8n.available && n8n.instances?.length ? (
          <button type="button" className="btn btn-sm phone-head-link" onClick={() => setState({ view: "pipelines" })}>
            Pipelines
          </button>
        ) : null}
      </header>
      <div className="phone-waiting-list">
        <PipelineFailures rows={pipes.rows} base={pipes.base} now={Date.now()} />
        {agents.length ? (
          <ul>
            {agents.map((a) => (
              <li key={a.id}>
                <SideThreadRow agent={a} />
                {asked(a) && <p className="phone-waiting-q">{asked(a)}</p>}
              </li>
            ))}
          </ul>
        ) : pipes.rows.length ? null : (
          <p className="phone-empty">Nothing is waiting on you.</p>
        )}
      </div>
    </section>
  );
}

/** Each waiting thread's question, read off its screen now and then: the
 *  question's line when there's a picker, else its last line. */
function useQuestions(agents: Agent[]): Record<string, string> {
  const [out, setOut] = useState<Record<string, string>>({});
  const ids = agents.map((a) => `${a.id}:${a.alive}:${a.status}`).join(",");
  const latest = useRef(agents);
  latest.current = agents;
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    const read = async () => {
      const next: Record<string, string> = {};
      for (const a of latest.current) {
        // One at rest asks in its reply, not on its screen.
        if (a.status !== "needs_feedback") continue;
        const lines = document.hidden ? null : await readScreen(a).catch(() => null);
        if (!lines) continue;
        // What it asks about first (a command, a file), then the question.
        const q = findQuestion(lines);
        const text = q ? [...(q.detail ?? []).filter((l) => l.trim()), q.prompt].filter(Boolean).join(" · ") : lastRows(lines, 1)[0];
        if (text) next[a.id] = text.trim();
      }
      if (!live) return;
      setOut(next);
      t = setTimeout(read, QUESTION_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ids]);
  return out;
}

/** Whether the on-screen keyboard is up: the visual viewport has lost more
 *  than a toolbar's height. */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setUp(Math.abs(vv.scale - 1) < 0.01 && window.innerHeight - vv.height > 120);
    update();
    vv.addEventListener("resize", update);
    return () => vv.removeEventListener("resize", update);
  }, []);
  return up;
}

/** Pull down from the top of the thread list or Waiting, and let go, to
 *  connect to the daemon afresh: a new snapshot of every thread. */
function usePullToRefresh(on: boolean): { at: number; busy: boolean } {
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!on) return;
    let from: { x: number; y: number } | null = null;
    let dist = 0;
    const start = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      const scroller = target?.closest(".phone-waiting-list, .column-sidebar .sidebar-scroll");
      const held = target?.closest("input, textarea, .scrim, .sheet-scrim, .is-lifted");
      from = scroller && !held && e.touches.length === 1 && scroller.scrollTop <= 0 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      dist = 0;
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const t = e.touches[0];
      const dy = t.clientY - from.y;
      if (dy < 0 || Math.abs(t.clientX - from.x) > Math.abs(dy)) {
        from = null;
        dist = 0;
        setAt(0);
        return;
      }
      dist = Math.min(PULL_MAX, dy * 0.5);
      setAt(dist);
    };
    const end = () => {
      if (!from) return;
      from = null;
      setAt(0);
      if (dist < PULL_PX) return;
      dist = 0;
      setBusy(true);
      // Long enough to be seen, even when the snapshot is back at once.
      const shown = new Promise((r) => setTimeout(r, 600));
      void Promise.allSettled([refreshNow(), shown]).then(() => setBusy(false));
    };
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: true });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
      setAt(0);
    };
  }, [on]);
  return { at, busy };
}

function TabGlyph({ tab }: { tab: PhoneTab }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>
      {tab === "threads" && (
        <>
          <path {...p} d="M8 6.5h12M8 12h12M8 17.5h12" />
          <circle cx="4" cy="6.5" r="1.2" fill="currentColor" />
          <circle cx="4" cy="12" r="1.2" fill="currentColor" />
          <circle cx="4" cy="17.5" r="1.2" fill="currentColor" />
        </>
      )}
      {tab === "waiting" && (
        <>
          <path {...p} d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5Z" />
          <path {...p} d="M10 8.6a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.4" />
          <circle cx="12" cy="13.6" r="0.9" fill="currentColor" />
        </>
      )}
      {tab === "usage" && (
        <>
          <path {...p} d="M4 20h16" />
          <path {...p} d="M7 16.5V11M12 16.5V6M17 16.5v-3.5" />
        </>
      )}
      {tab === "settings" && (
        <>
          <circle {...p} cx="12" cy="12" r="3" />
          <path
            {...p}
            transform="translate(1.8 1.8) scale(0.85)"
            strokeWidth={2.1}
            d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"
          />
        </>
      )}
    </svg>
  );
}
