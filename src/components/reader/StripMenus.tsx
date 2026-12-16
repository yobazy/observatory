// The strip under the reply box (ComposerStrip.tsx) with its two menus: the
// mode opens the project's three levels, the model opens the thread's models
// and efforts. Each row says what it does, has a number key, and says so
// when it won't reach this running thread. A model switch on a thread more
// than half full asks first, since the whole thread is read again. The words
// and rules are stripMenus.ts's; what a pick does is stripSwitch.ts's.
//
// Opened from the strip, the menu takes the keys (digits, ↑↓, ↵, Esc) and
// gives the focus back to the reply box when it closes.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { projectPermissions, useCards } from "../../nebula/cards";
import type { Gauge, TContext } from "../../nebula/contextGauge";
import { leadIds } from "../../nebula/lead";
import { modelName } from "../../nebula/composerStrip";
import { afterSwitch, confirmWords, modeRows, modelMenu, needsConfirm, type Change, type MenuRow } from "../../nebula/stripMenus";
import { setMode, switchThread, useSwitched } from "../../nebula/stripSwitch";
import { useAppState } from "../../nebula/store";
import { projectOfAgent } from "../../nebula/threadCare";
import type { Agent } from "../../nebula/types";
import { ComposerStrip } from "./ComposerStrip";
import "./stripMenus.css";

type Open = { which: "mode" | "model"; at: DOMRect; g: Gauge | null };

/** A row with what picking it does. */
export type Pickable = MenuRow & { pick: () => void; ask?: { title: string; body: string } };

export function StripMenus(p: { agent: Agent; context?: TContext; box: RefObject<HTMLTextAreaElement | null>; blocked: boolean }) {
  const { agent, context } = p;
  const state = useAppState();
  const cards = useCards();
  const [open, setOpen] = useState<Open | null>(null);
  const project = projectOfAgent(state, agent.id);
  const level = projectPermissions(project ? cards[project.id] : null, state.prefs.permissionsDefault).level;
  const lead = leadIds(cards, state.prefs.topLead).has(agent.id);
  const now = afterSwitch({ model: agent.model, effort: agent.effort, ran: context?.model ?? null, ranAt: context?.at ?? null }, useSwitched(agent));
  const menu = modelMenu({ kind: agent.kind, ...now });
  const close = () => {
    setOpen(null);
    p.box.current?.focus();
  };
  // A thread that goes to wait on you, or its machine out of reach, shuts it.
  useEffect(() => {
    if (p.blocked) setOpen(null);
  }, [p.blocked]);

  let title = "";
  let sub: string | null = null;
  let groups: { head: string | null; rows: Pickable[] }[] = [];
  let footer: string[] = [];
  if (open?.which === "mode" && project) {
    title = `Mode for ${project.name}`;
    sub = "Every thread in the project follows it.";
    groups = [{ head: null, rows: modeRows(agent.kind, level).map((r) => ({ ...r, pick: () => void setMode(project, r.id) })) }];
  } else if (open?.which === "model" && menu) {
    const pick = (c: Change, label: string, r: MenuRow): Pickable => ({
      ...r,
      pick: () => void switchThread(agent, c, label),
      ask: needsConfirm(c, menu.live, open.g?.pct ?? null) ? confirmWords(agent.name, label, open.g!.pct!) : undefined,
    });
    title = `${agent.name} runs on ${now.ran || now.model ? modelName(now.ran ?? now.model!) : "the default model"}`;
    groups = [
      { head: menu.models.length ? "Model" : null, rows: menu.models.map((r) => pick({ what: "model", value: r.id }, r.label, r)) },
      { head: "Effort", rows: menu.efforts.map((r) => pick({ what: "effort", value: r.id }, r.id, r)) },
    ].filter((g) => g.rows.length);
    footer = menu.footer;
  }

  return (
    <>
      <ComposerStrip
        agent={agent}
        context={context}
        onMode={project && !lead ? (at) => setOpen({ which: "mode", at: at.getBoundingClientRect(), g: null }) : undefined}
        onModel={menu && !p.blocked ? (at, g) => setOpen({ which: "model", at: at.getBoundingClientRect(), g }) : undefined}
      />
      {open && groups.length > 0 && <StripMenu at={open.at} title={title} sub={sub} groups={groups} footer={footer} onClose={close} />}
    </>
  );
}

/** The menu over the strip: rows with their lines and keys, and the
 *  question a row asks before it's picked, kept inside the window above
 *  where it opened (it scrolls when that's short). New task's model choice
 *  opens it too (StartModel.tsx). */
export function StripMenu(p: { at: DOMRect; title: string; sub: string | null; groups: { head: string | null; rows: Pickable[] }[]; footer: string[]; onClose: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const rows = p.groups.flatMap((g) => g.rows);
  const [hover, setHover] = useState(() => Math.max(0, rows.findIndex((r) => r.current)));
  const [asking, setAsking] = useState<Pickable | null>(null);
  const [left, setLeft] = useState(p.at.left);
  const { onClose } = p;

  useLayoutEffect(() => {
    const w = el.current?.offsetWidth ?? 0;
    setLeft(Math.max(8, Math.min(p.at.left - 8, window.innerWidth - w - 8)));
    el.current?.focus();
  }, [p.at]);
  useEffect(() => {
    const away = (e: PointerEvent) => !el.current?.contains(e.target as Node) && onClose();
    const gone = () => onClose();
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", gone);
    window.addEventListener("resize", gone);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", gone);
      window.removeEventListener("resize", gone);
    };
  }, [onClose]);

  const choose = (r: Pickable) => {
    if (r.current) return onClose();
    if (r.ask && asking !== r) return setAsking(r);
    onClose();
    r.pick();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      if (asking) setAsking(null);
      else onClose();
    } else if (e.key === "Tab") onClose();
    else if (asking) {
      if (e.key === "Enter") choose(asking);
      else return;
    } else if (e.key === "ArrowDown") setHover((h) => (h + 1) % rows.length);
    else if (e.key === "ArrowUp") setHover((h) => (h - 1 + rows.length) % rows.length);
    else if (e.key === "Enter" || e.key === " ") choose(rows[hover]);
    else {
      const r = rows.find((x) => x.key === e.key);
      if (!r) return;
      choose(r);
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return createPortal(
    <div
      ref={el}
      className="menu strip-menu"
      role="menu"
      aria-label={p.title}
      tabIndex={-1}
      style={{ left, bottom: window.innerHeight - p.at.top + 6, maxHeight: Math.max(160, p.at.top - 14) }}
      onKeyDown={onKey}
    >
      {asking?.ask ? (
        <div className="strip-ask" role="alertdialog" aria-label={asking.ask.title}>
          <p className="strip-ask-title">{asking.ask.title}</p>
          <p className="strip-ask-body">{asking.ask.body}</p>
          <div className="strip-ask-buttons">
            <button type="button" className="btn" onClick={() => setAsking(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => choose(asking)}>
              Switch <kbd>↵</kbd>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="strip-menu-head">
            <span className="strip-menu-title">{p.title}</span>
            {p.sub && <span className="strip-menu-sub">{p.sub}</span>}
          </div>
          {p.groups.map((g, gi) => (
            <div key={g.head ?? gi} role="group" aria-label={g.head ?? undefined}>
              {g.head && <div className="strip-menu-group">{g.head}</div>}
              {g.rows.map((r) => {
                const i = rows.indexOf(r);
                return (
                  <button
                    key={r.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={r.current}
                    tabIndex={-1}
                    className={`strip-row${i === hover ? " is-hover" : ""}${r.free ? " is-free" : ""}`}
                    onMouseEnter={() => setHover(i)}
                    onClick={() => choose(r)}
                  >
                    <span className="strip-row-tick" aria-hidden>
                      {r.current ? "✓" : ""}
                    </span>
                    <span className="strip-row-text">
                      <span className="strip-row-label">{r.label}</span>
                      <span className="strip-row-line">{r.line}</span>
                      {r.note && <span className="strip-row-note">{r.note}</span>}
                    </span>
                    <kbd className="strip-row-key">{r.key}</kbd>
                  </button>
                );
              })}
            </div>
          ))}
          {p.footer.length > 0 && (
            <div className="strip-menu-foot">
              {p.footer.map((f) => (
                <p key={f}>{f}</p>
              ))}
            </div>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
