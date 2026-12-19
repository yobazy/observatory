// The strip under the reply box (ComposerStrip.tsx) with its two menus: the
// mode opens the project's three levels, the model opens the thread's models
// and efforts. Each mode says what it does, has a number key, and says so
// when it won't reach this running thread. The model menu is kept short: a
// row a model with a few words beside it, and the efforts as one scale,
// weakest first, with the pointed-at level's line under it. A model switch
// on a thread more than half full asks first, since the whole thread is read
// again. The words and rules are stripMenus.ts's; what a pick does is
// stripSwitch.ts's.
//
// Opened from the strip, the menu takes the keys (digits, ↑↓, ←→ along the
// scale, ↵, Esc) and gives the focus back to the reply box when it closes.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { projectPermissions, useCards } from "../../nebula/cards";
import type { Gauge, TContext } from "../../nebula/contextGauge";
import { leadIds } from "../../nebula/lead";
import { modelName } from "../../nebula/composerStrip";
import { OWN_EFFORT, afterSwitch, confirmWords, modeRows, modelMenu, moveHover, needsConfirm, type Change, type MenuRow } from "../../nebula/stripMenus";
import { setMode, switchThread, useSwitched } from "../../nebula/stripSwitch";
import { useAppState } from "../../nebula/store";
import { projectOfAgent } from "../../nebula/threadCare";
import type { Agent } from "../../nebula/types";
import { ComposerStrip } from "./ComposerStrip";
import "./stripMenus.css";

type Open = { which: "mode" | "model"; at: DOMRect; g: Gauge | null };

/** A row with what picking it does. */
export type Pickable = MenuRow & { pick: () => void; ask?: { title: string; body: string } };

/** A menu's rows under a heading: `tight` puts each row's line beside its
 *  label, `scale` lays them out as one row of steps, weakest first. */
export type Group = { head: string | null; rows: Pickable[]; tight?: boolean; scale?: boolean };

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
  let groups: Group[] = [];
  let footer: string[] = [];
  let hint: string | null = null;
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
      { head: "Model", tight: true, rows: menu.models.map((r) => pick({ what: "model", value: r.id }, r.label, r)) },
      { head: "Effort", scale: true, rows: menu.efforts.map((r) => pick({ what: "effort", value: r.id }, r.id, r)) },
    ].filter((g) => g.rows.length);
    footer = menu.footer;
    hint = menu.hint;
  }

  return (
    <>
      <ComposerStrip
        agent={agent}
        context={context}
        onMode={project && !lead ? (at) => setOpen({ which: "mode", at: at.getBoundingClientRect(), g: null }) : undefined}
        onModel={menu && !p.blocked ? (at, g) => setOpen({ which: "model", at: at.getBoundingClientRect(), g }) : undefined}
      />
      {open && groups.length > 0 && <StripMenu at={open.at} title={title} sub={sub} bare={open.which === "model"} groups={groups} footer={footer} hint={hint} onClose={close} />}
    </>
  );
}

/** The menu over the strip: rows with their lines and keys, and the
 *  question a row asks before it's picked, kept inside the window above
 *  where it opened (it scrolls when that's short). `bare` leaves the title
 *  to the button it opened from. New task's model choice opens it too
 *  (StartModel.tsx). */
export function StripMenu(p: {
  at: DOMRect;
  title: string;
  sub: string | null;
  bare?: boolean;
  groups: Group[];
  footer: string[];
  hint?: string | null;
  onClose: () => void;
}) {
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
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const key = e.key;
      const shape = p.groups.map((g) => ({ rows: g.rows.length, scale: g.scale, current: Math.max(0, g.rows.findIndex((r) => r.current)) }));
      setHover((h) => moveHover(shape, h, key));
    } else if (e.key === "Enter" || e.key === " ") choose(rows[hover]);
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
          {!p.bare && (
            <div className="strip-menu-head">
              <span className="strip-menu-title">{p.title}</span>
              {p.sub && <span className="strip-menu-sub">{p.sub}</span>}
            </div>
          )}
          {p.groups.map((g, gi) => (
            <div key={g.head ?? gi} role="group" aria-label={g.head ?? undefined} className={g.tight ? "strip-tight" : undefined}>
              {g.head && <div className="strip-menu-group">{g.head}</div>}
              {g.scale && <Scale rows={g.rows} from={rows.indexOf(g.rows[0])} hover={hover} onHover={setHover} onPick={choose} />}
              {(g.scale ? [] : g.rows).map((r) => {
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
                      {r.note && !g.tight && <span className="strip-row-note">{r.note}</span>}
                    </span>
                    <kbd className="strip-row-key">{r.key}</kbd>
                  </button>
                );
              })}
            </div>
          ))}
          {p.footer.length > 0 && (
            <div className="strip-menu-foot" title={p.hint ?? undefined}>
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

/** A group as one scale: a step a level, weakest first, filled up to the
 *  ticked one, and under them the line of the level pointed at (else the
 *  ticked one) with its number key. `from` is its first row's place among
 *  all the menu's rows. */
function Scale(p: { rows: Pickable[]; from: number; hover: number; onHover: (i: number) => void; onPick: (r: Pickable) => void }) {
  const now = p.rows.findIndex((r) => r.current);
  const at = p.hover - p.from;
  const shown = p.rows[at] ?? p.rows[now];
  return (
    <div className="strip-scale">
      <div className="strip-steps">
        {p.rows.map((r, i) => (
          <button
            key={r.id}
            type="button"
            role="menuitemradio"
            aria-checked={r.current}
            aria-label={`${r.label}: ${r.line}`}
            tabIndex={-1}
            className={`strip-step${i === at ? " is-hover" : ""}${i <= now ? " is-on" : ""}${r.current ? " is-current" : ""}`}
            onMouseEnter={() => p.onHover(p.from + i)}
            onClick={() => p.onPick(r)}
          >
            <span className="strip-step-bar" aria-hidden />
            <span className="strip-step-word">{r.label}</span>
          </button>
        ))}
      </div>
      <div className="strip-scale-line">
        <span>{shown ? shown.line : OWN_EFFORT}</span>
        {shown && <kbd>{shown.key}</kbd>}
      </div>
    </div>
  );
}
