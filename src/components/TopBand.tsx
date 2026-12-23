// The top band's shared parts: every page starts with one 36px row
// (`.top-band`, styles.css), level with the window's traffic lights. These
// are the pieces more than one band uses: the live threads' plates at its
// right end, and a "…" menu for the actions that don't fit beside them.
import { OWN_THREAD } from "../nebula/ownThread";
import { oneEach } from "../nebula/itemsNow";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { POP_EXIT, useExit } from "./useExit";
import { projectOfWorktree, threadAgents, useAppState } from "../nebula/store";
import { statusLabel } from "../nebula/status";
import { liveThreads } from "../nebula/live";
import type { Agent } from "../nebula/types";
import { plateTone } from "./Plate";
import { AgentDot } from "./StatusDot";
import { AgentIcon } from "./AgentIcon";
import { selectAgent } from "./Sidebar";
import { ContextMenu, type MenuItem } from "./Menu";

/** One small icon and the gap after it. */
const STEP = 26;
/** Room for the "+N" button when not every icon fits. */
const MORE = 36;

/** Every thread that's moving or waiting on you, across projects, as a small
 *  plate at the band's right end. A click opens its thread. When the band
 *  hasn't room for all of them, "+N" opens the whole strip in a popover. */
export function LivePlates({ current }: { current: string | undefined }) {
  const state = useAppState();
  const live = liveThreads(oneEach(state, threadAgents(state).filter((a) => !a.archived)));
  const box = useRef<HTMLElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState(false);
  // A thread's own window is for that one.
  const any = !OWN_THREAD && live.length > 0;
  // Its width comes from the band (flex-basis below), never from how many
  // plates it holds, so measuring it doesn't loop.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, [any]);
  if (!any) return null;
  const all = live.length * STEP;
  const fits = width >= all - 5 ? live.length : Math.max(0, Math.floor((width - MORE) / STEP));
  const hidden = live.length - fits;
  const name = (a: Agent) => {
    const project = projectOfWorktree(state, a.worktree_id)?.name;
    return `${a.name}${project ? `, in ${project}` : ""}: ${statusLabel(a)}`;
  };
  return (
    <nav ref={box} className="band-live" aria-label="Live threads" style={{ flexBasis: all }}>
      {live.slice(0, fits).map((a) => (
        <button
          key={a.id}
          className={`band-lens is-${plateTone(a)}${a.id === current ? " is-on" : ""}`}
          onClick={() => selectAgent(a)}
          aria-current={a.id === current ? "true" : undefined}
          aria-label={name(a)}
          title={name(a)}
        >
          <AgentDot agent={a} plate={<AgentIcon agent={a} size={18} />} />
        </button>
      ))}
      {hidden > 0 && (
        <button
          ref={more}
          className="band-live-more"
          aria-haspopup="dialog"
          aria-expanded={open}
          title={`Every live thread (${live.length})`}
          onClick={() => setOpen((o) => !o)}
        >
          +{hidden}
        </button>
      )}
      {open && hidden > 0 && (
        <LivePopover anchor={more.current} onClose={() => setOpen(false)}>
          {live.map((a) => (
            <button
              key={a.id}
              className={`lens is-${plateTone(a)}${a.id === current ? " is-on" : ""}`}
              onClick={() => {
                setOpen(false);
                selectAgent(a);
              }}
              aria-current={a.id === current ? "true" : undefined}
              title={name(a)}
            >
              <AgentDot agent={a} plate={<AgentIcon agent={a} size={44} />} />
              <span className="lens-name">{a.name}</span>
            </button>
          ))}
        </LivePopover>
      )}
    </nav>
  );
}

/** The full Live strip, under its "+N", kept inside the window. Esc or a
 *  click elsewhere closes it. */
function LivePopover({ anchor, onClose, children }: { anchor: HTMLElement | null; onClose: () => void; children: React.ReactNode }) {
  const pop = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useExit(pop, "live-pop", POP_EXIT);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!el || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const w = el.getBoundingClientRect().width;
    setAt({ left: Math.max(8, Math.min(a.right - w, window.innerWidth - w - 8)), top: a.bottom + 6 });
    el.focus();
  }, [anchor]);
  useEffect(() => {
    const away = (e: Event) => {
      if (!pop.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
      anchor?.focus();
    };
    window.addEventListener("mousedown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={pop}
      className="live-pop"
      role="dialog"
      aria-label="Live threads"
      tabIndex={-1}
      style={at ? { left: at.left, top: at.top } : { visibility: "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** "…": the band's less-used actions, for when the band is too narrow to show
 *  them as buttons (styles.css shows one or the other by the band's width). */
export function BandMore({ items, label = "More actions" }: { items: MenuItem[]; label?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!items.length) return null;
  return (
    <>
      <button
        className="icon-btn band-more"
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={label}
        title={label}
        onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setAt({ x: b.right - 180, y: b.bottom + 4 });
        }}
      >
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
          <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
          <circle cx="8" cy="8" r="1.3" fill="currentColor" />
          <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
        </svg>
      </button>
      {at && <ContextMenu items={items} x={at.x} y={at.y} label={label} onClose={() => setAt(null)} />}
    </>
  );
}
