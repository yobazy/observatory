import { treeName } from "../nebula/copies";
import { itemOf, useItemFacts } from "../nebula/itemsNow";
import { ItemLine, speaksUp } from "./StageLine";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { POP_EXIT, useExit } from "./useExit";
import { projectOfWorktree, useAppState } from "../nebula/store";
import { labelTone, speaker, threadLabel } from "../nebula/standingNow";
import { agentSpec, relativeTime } from "../nebula/status";
import { AgentDot } from "./StatusDot";
import { findQuestion, lastRows, readScreen } from "../nebula/screen";
import { useSessionCosts } from "../nebula/budget";
import { money, sessionKey } from "../nebula/usage";
import { useThreadIndex } from "../nebula/threadIndex";
import { withoutAddedLine } from "../nebula/addedLines";
import { homeShort, startedAt } from "../nebula/rowLine";
import { noteOf } from "../nebula/branchNotes";
import "./branchNote.css";

const DELAY_MS = 600;
const POLL_MS = 2_000;
const WIDTH = 380;
/** The card's height before it's measured. */
const HEIGHT = 330;

/** Hover a task row (anything marked `data-agent`) inside the returned
 *  container for a moment to see where it's at: its branch, worktree, agent,
 *  when it started and what its last turn did, then its last prompt and the
 *  end of its screen, without opening it. Delegated from the container so
 *  rows needn't know about it. */
export function useHoverPreview() {
  const [hover, setHover] = useState<{ id: string; rect: DOMRect } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<string | null>(null);

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    current.current = null;
    setHover(null);
  }, []);

  const onMouseOver = useCallback((e: React.MouseEvent) => {
    // A touch screen fires mouseover on a tap, and nothing takes it away.
    if (!window.matchMedia("(hover: hover)").matches) return;
    const found = (e.target as HTMLElement).closest<HTMLElement>("[data-agent]");
    // A row in an area inside this one (a project's list in the sidebar's)
    // is that area's to preview.
    const row = found?.closest("[data-preview]") === e.currentTarget ? found : null;
    const id = row?.dataset.agent ?? null;
    if (id === current.current) return;
    if (timer.current) clearTimeout(timer.current);
    current.current = id;
    setHover(null);
    if (!row || !id) return;
    timer.current = setTimeout(() => {
      // A drag or a click in the meantime moves on without a preview.
      if (current.current === id && !document.querySelector(".is-dragging")) setHover({ id, rect: row.getBoundingClientRect() });
    }, DELAY_MS);
  }, []);

  // Anything that moves the rows out from under the pointer ends it.
  useEffect(() => {
    if (!hover) return;
    const off = () => clear();
    window.addEventListener("scroll", off, true);
    window.addEventListener("mousedown", off, true);
    window.addEventListener("keydown", off, true);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("scroll", off, true);
      window.removeEventListener("mousedown", off, true);
      window.removeEventListener("keydown", off, true);
      window.removeEventListener("blur", off);
    };
  }, [hover, clear]);

  const element = hover ? <Preview id={hover.id} rect={hover.rect} /> : null;
  return { onMouseOver, onMouseLeave: clear, element };
}

/** A part of the window whose thread rows show the card on hover. */
export function PreviewArea({ className, children }: { className?: string; children: ReactNode }) {
  const preview = useHoverPreview();
  return (
    <div className={className} data-preview onMouseOver={preview.onMouseOver} onMouseLeave={preview.onMouseLeave}>
      {children}
      {preview.element}
    </div>
  );
}

function Preview({ id, rect }: { id: string; rect: DOMRect }) {
  const state = useAppState();
  const agent = state.agents[id];
  const [screen, setScreen] = useState<string[] | null | undefined>(undefined);
  const costs = useSessionCosts();
  useItemFacts();
  // What the app already knows of its last turn (threadIndexRunner.ts).
  const summary = useThreadIndex()[id]?.summary;

  useEffect(() => {
    if (!agent?.alive) return setScreen(null);
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    // Each read waits for the last: a slow daemon mustn't pile them up.
    const read = async () => {
      const lines = await readScreen(agent, 24_000).catch(() => null);
      if (!live) return;
      setScreen(lines);
      t = setTimeout(read, POLL_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, agent?.alive]);

  // Its own height, which grows with its facts and once its screen is read,
  // so a row low in the window doesn't push its end off the bottom.
  const card = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(HEIGHT);
  // It fades where it stood when the pointer moves on (useExit.ts).
  useExit(card, "preview", POP_EXIT);
  useLayoutEffect(() => {
    const h = card.current?.offsetHeight;
    if (h && h !== height) setHeight(h);
  });

  if (!agent) return null;
  const item = itemOf(state, agent);
  const says = speaker(item);
  const staged = speaksUp(state, item);
  const wt = state.worktrees[agent.worktree_id];
  const project = projectOfWorktree(state, agent.worktree_id);
  const prompts = agent.recent_prompts;
  const last = prompts[prompts.length - 1];
  const queued = state.queue[agent.id]?.length ?? 0;
  const question = screen ? findQuestion(screen) : null;
  const cost = agent.session_id ? costs.get(sessionKey(agent.kind, agent.session_id)) : undefined;
  const started = startedAt(prompts);
  // The branch's note (S94): where things stood when it was left.
  const note = noteOf(state.prefs, wt?.path);

  // Beside the row, on whichever side has room, kept inside the window.
  const right = rect.right + 10 + WIDTH < window.innerWidth;
  const left = right ? rect.right + 10 : Math.max(8, rect.left - WIDTH - 10);
  const top = Math.max(8, Math.min(rect.top - 6, window.innerHeight - height - 8));
  // It grows out of the row it's about: from its edge nearest the row, level with it.
  const transformOrigin = `${right ? 0 : WIDTH}px ${rect.top + rect.height / 2 - top}px`;

  return createPortal(
    <div className="preview" ref={card} style={{ left, top, width: WIDTH, transformOrigin }} role="tooltip">
      <header className="preview-head">
        <AgentDot agent={item.speaks} />
        <span className="preview-name">{agent.name}</span>
        <span className={`pill pill-${labelTone(says)}`}>{threadLabel(says)}</span>
      </header>
      <dl className="preview-facts">
        {staged && (
          <>
            <dt>Stage</dt>
            <dd className="preview-stage">
              <ItemLine item={item} plain={null} />
            </dd>
          </>
        )}
        {wt && (
          <>
            <dt>Branch</dt>
            <dd>{wt.is_main ? `${treeName(wt)}, the main checkout` : treeName(wt)}</dd>
            <dt>Worktree</dt>
            <dd className="preview-path">{homeShort(wt.path)}</dd>
          </>
        )}
        {note && (
          <>
            <dt>Note</dt>
            <dd className="preview-note">{note}</dd>
          </>
        )}
        <dt>Agent</dt>
        <dd>{agentSpec(agent)}</dd>
        {started !== null && (
          <>
            <dt>Started</dt>
            <dd>{ago(started)}</dd>
          </>
        )}
        {summary && (
          <>
            <dt>Last turn</dt>
            <dd>{summary}</dd>
          </>
        )}
      </dl>
      <p className="preview-meta">
        {project?.name} · {relativeTime(agent.status_changed_at) || "now"}
        {cost !== undefined && cost >= 0.01 ? ` · ${money(cost)}` : ""}
      </p>
      {last && (
        <p className="preview-prompt">
          <span className="preview-label">{prompts.length > 1 ? `Latest of ${prompts.length} prompts` : "Prompt"}</span>
          {withoutAddedLine(last.text)}
        </p>
      )}
      {question ? (
        <p className="preview-question">
          <span className="preview-label">Asking</span>
          {question.prompt || "A question"} ({question.choices.map((c) => c.label.split(/[,(]/)[0].trim()).join(" / ")})
        </p>
      ) : null}
      {screen === undefined ? (
        <p className="preview-muted">Reading its screen…</p>
      ) : screen === null ? (
        <p className="preview-muted">{agent.alive ? "Its screen couldn't be read." : "Asleep: its terminal wakes when you open it."}</p>
      ) : (
        <pre className="preview-screen">{lastRows(screen, 9).join("\n")}</pre>
      )}
      {queued > 0 && (
        <p className="preview-muted">
          {queued} queued {queued === 1 ? "prompt" : "prompts"} to send next
        </p>
      )}
    </div>,
    document.body,
  );
}

/** "3m ago", or "just now". */
function ago(ms: number): string {
  const t = relativeTime(ms);
  return !t || t === "now" ? "just now" : `${t} ago`;
}
