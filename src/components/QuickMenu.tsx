// The Quick button above a thread's terminal and beside the Read view's reply
// box: a menu of the quick commands for that thread's project and for every
// project (quickCommands.ts), each sent to the thread with a click, its
// number, or ↵. Filter by typing once there are more than a handful.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): components/tab-bar/quick-commands/TabBarQuickCommandsMenuContent.tsx
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getState } from "../nebula/store";
import { quickDetail, type QuickCommand } from "../nebula/quickCommands";
import { openQuickSettings, quickTarget, runQuick, useQuickFor } from "../nebula/quickRun";
import type { SessionRef } from "../nebula/types";
import { MENU_EXIT, markPicked } from "./Menu";
import { useExit } from "./useExit";
import "../quick.css";

/** More than this many and the menu has a filter box. */
const FILTER_PAST = 6;

/** `onSent` takes the focus after a send (the terminal, to type on); without
 *  it, focus comes back to the button. */
export function QuickButton(p: { session: SessionRef | null; reading?: boolean; className?: string; onSent?: () => void }) {
  const { session, reading, className } = p;
  const { project, every } = useQuickFor(session);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!session) return null;
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`btn btn-sm quick-btn${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Quick commands: send a saved prompt or command to this thread"
        onClick={() => setOpen((o) => !o)}
      >
        Quick <span aria-hidden>▾</span>
      </button>
      {open && button.current && (
        <QuickMenu
          anchor={button.current}
          project={project}
          every={every}
          onClose={() => setOpen(false)}
          onRun={(c) => {
            if (p.onSent) {
              setOpen(false);
              p.onSent();
            } else close();
            void runQuick(c, session, reading);
          }}
          onAdd={() => {
            setOpen(false);
            openQuickSettings({ project: quickTarget(getState(), session)?.repo ?? undefined });
          }}
          onEdit={() => {
            setOpen(false);
            openQuickSettings();
          }}
          onEscape={close}
        />
      )}
    </>
  );
}

function QuickMenu(p: {
  anchor: HTMLElement;
  project: QuickCommand[];
  every: QuickCommand[];
  onClose: () => void;
  onRun: (c: QuickCommand) => void;
  onAdd: () => void;
  onEdit: () => void;
  onEscape: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState(0);
  const [at, setAt] = useState<{ left: number; top: number; transformOrigin: string } | null>(null);
  useExit(menu, "quick-menu", MENU_EXIT);
  const total = p.project.length + p.every.length;
  const filtering = total > FILTER_PAST;

  const q = query.trim().toLowerCase();
  const hit = (c: QuickCommand) => !q || c.name.toLowerCase().includes(q) || c.text.toLowerCase().includes(q);
  const groups = useMemo(
    () => [
      { title: "This project", list: p.project.filter(hit) },
      { title: p.project.length ? "Every project" : null, list: p.every.filter(hit) },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.project, p.every, q],
  );
  const shown = groups.flatMap((g) => g.list);
  useEffect(() => setHover(0), [q]);

  // Below the button, or above it where there's no room (the reply box sits low).
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const b = p.anchor.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const below = b.bottom + 6;
    const top = below + r.height > window.innerHeight - 8 ? Math.max(8, b.top - 6 - r.height) : below;
    const left = Math.max(8, Math.min(b.left, window.innerWidth - r.width - 8));
    // It grows out of the button.
    const transformOrigin = `${b.left + b.width / 2 - left}px ${top === below ? 0 : r.height}px`;
    setAt({ left, top, transformOrigin });
    (input.current ?? el).focus();
  }, [p.anchor, shown.length]);

  useEffect(() => {
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !p.anchor.contains(t)) p.onClose();
    };
    const close = () => p.onClose();
    window.addEventListener("mousedown", away, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [p]);

  // The rows after the commands: add one, edit them all.
  const extra = [
    { label: "Add a quick command…", run: p.onAdd },
    { label: "Edit quick commands…", run: p.onEdit },
  ];
  const count = shown.length + extra.length;
  const pick = (i: number) => {
    markPicked(menu.current, i);
    return i < shown.length ? p.onRun(shown[i]) : extra[i - shown.length]?.run();
  };

  let n = -1;
  return createPortal(
    <div
      ref={menu}
      className="menu quick-menu"
      role="menu"
      aria-label="Quick commands"
      tabIndex={-1}
      style={at ?? { left: -9999, top: -9999 }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") setHover((h) => (h + 1) % count);
        else if (e.key === "ArrowUp") setHover((h) => (h - 1 + count) % count);
        else if (e.key === "Enter") pick(hover);
        else if (e.key === "Escape") p.onEscape();
        else if (e.key === "Tab") p.onClose();
        else if (!filtering && /^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && Number(e.key) <= shown.length) pick(Number(e.key) - 1);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {filtering && (
        <input
          ref={input}
          className="quick-filter"
          value={query}
          placeholder="Filter quick commands"
          aria-label="Filter quick commands"
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {total === 0 && <p className="quick-menu-empty">No quick commands for this thread yet.</p>}
      {total > 0 && shown.length === 0 && <p className="quick-menu-empty">Nothing matches “{query.trim()}”.</p>}
      {groups.map(
        (g) =>
          g.list.length > 0 && (
            <div key={g.title ?? "every"} role="group" aria-label={g.title ?? "Quick commands"}>
              {g.title && <div className="quick-menu-head">{g.title}</div>}
              {g.list.map((c) => {
                const i = ++n;
                return (
                  <button
                    key={c.id}
                    role="menuitem"
                    tabIndex={-1}
                    className={`menu-item quick-item${i === hover ? " is-hover" : ""}`}
                    onMouseEnter={() => setHover(i)}
                    onClick={() => pick(i)}
                  >
                    <span className="quick-item-name">{c.name}</span>
                    <span className="quick-item-detail">{quickDetail(c)}</span>
                    {!filtering && i < 9 && <kbd className="menu-keys">{i + 1}</kbd>}
                  </button>
                );
              })}
            </div>
          ),
      )}
      <div className="menu-rule" role="separator" />
      {extra.map((x, j) => {
        const i = shown.length + j;
        return (
          <button
            key={x.label}
            role="menuitem"
            tabIndex={-1}
            className={`menu-item${i === hover ? " is-hover" : ""}`}
            onMouseEnter={() => setHover(i)}
            onClick={() => pick(i)}
          >
            {x.label}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
