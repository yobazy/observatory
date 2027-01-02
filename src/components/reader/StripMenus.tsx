// The strip under the reply box (ComposerStrip.tsx) with its two menus: the
// mode opens the project's three levels, the model opens the thread's models
// and efforts. Each mode says what it does, has a number key, and says so
// when it won't reach this running thread. The model menu lists the versions
// the thread's CLI has, with a box to find one by typing and the older ones
// folded, over the efforts as one row of steps, weakest first, with the
// pointed-at level's line beside the heading. It stays open, so a model and an effort can both be
// picked. After a pick, ↵ again closes it. A model switch
// on a thread more than half full asks first, since the whole thread is read
// again. Below those are the agents from other CLIs the thread can continue
// in: picking one shows that agent's own models and efforts, to start the new
// thread on (`to`). The words and rules are
// stripMenus.ts's; what a pick does is stripSwitch.ts's, or for another
// agent continueThread.ts's.
//
// Opened from the strip, the menu takes the keys (the mode's digits, ↑↓, ←→
// along the steps, ↵, Esc) and gives the focus back to the reply box when it closes.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { projectPermissions, useCards } from "../../nebula/cards";
import type { ContinueChoice } from "../../nebula/continuation";
import { choicesFor, continueReason, continueThread } from "../../nebula/continueThread";
import type { Gauge, TContext } from "../../nebula/contextGauge";
import { leadIds } from "../../nebula/lead";
import { modelName } from "../../nebula/composerStrip";
import { fitEffort, type ModelOption } from "../../nebula/modelCatalog";
import { useModels } from "../../nebula/models";
import { ELSEWHERE, SAME_CHECKOUT, agentRows, confirmWords, continueWords, listedRows, modeRows, modelMenu, moveHover, needsConfirm, waitingSwitch, waitingWords, type Change, type MenuRow } from "../../nebula/stripMenus";
import { setMode, switchThread, useRunsOn } from "../../nebula/stripSwitch";
import { launchFor, menuBelow, pickModel, startMenu, startWords, type Launch, type Picked } from "../../nebula/startModel";
import { flash, useAppState } from "../../nebula/store";
import { loadStuck } from "../../nebula/stuck";
import { inOrder } from "../../nebula/talkSends";
import { projectOfAgent } from "../../nebula/threadCare";
import type { Agent, AgentKind } from "../../nebula/types";
import { ComposerStrip } from "./ComposerStrip";
import { AgentIcon } from "../AgentIcon";
import { EffortSteps } from "./EffortSteps";
import "./stripMenus.css";

type Open = { which: "mode" | "model"; at: DOMRect; g: Gauge | null };

/** A row with what picking it does. */
export type Pickable = MenuRow & { pick: () => void; /** The menu stays open for another pick. */ stay?: boolean; /** The agent it's about, for its mark. */ agent?: AgentKind; ask?: { title: string; body: string; yes?: string } };

/** A menu's rows under a heading: `tight` puts each row's line beside its
 *  label, `search` puts a box over them once there are more than a few,
 *  `scale` lays them out as one row of steps, weakest first (`none` is said
 *  when it has none), `aside` is said across from the heading, and `apart` puts the group under the footer, which isn't
 *  about it. */
export type Group = { head: string | null; aside?: string; rows: Pickable[]; tight?: boolean; search?: boolean; scale?: boolean; none?: string | null; apart?: boolean };

/** The rows a new thread's model and effort are picked from (startModel.ts). */
export function startGroups(menu: NonNullable<ReturnType<typeof startMenu>>, offered: ModelOption[], now: Launch, picked: Picked, onPick: (p: Picked, field: "model" | "effort") => void): Group[] {
  return [
    { head: "Model", tight: true, search: true, rows: menu.models.map((r) => ({ ...r, stay: true, pick: () => onPick(pickModel(offered.find((m) => m.id === r.id)!, now, picked), "model") })) },
    { head: "Effort", scale: true, none: menu.noEffort, rows: menu.efforts.map((r) => ({ ...r, stay: true, pick: () => onPick({ ...picked, effort: r.id }, "effort") })) },
  ].filter((g) => g.rows.length || g.none);
}

/** Fewer rows than this are read quicker than searched. */
const SEARCH_FROM = 5;
const MORE = "more-models";

export function StripMenus(p: { agent: Agent; context?: TContext; box: RefObject<HTMLTextAreaElement | null>; blocked: boolean; lead?: boolean }) {
  const { agent, context } = p;
  const state = useAppState();
  const cards = useCards();
  const [open, setOpen] = useState<Open | null>(null);
  const [others, setOthers] = useState<{ choices: ContinueChoice[]; settings: Record<string, unknown> }>({ choices: [], settings: {} });
  // The agent it's about to continue in, and what's picked for it.
  const [to, setTo] = useState<{ kind: AgentKind; picked: Picked } | null>(null);
  const project = projectOfAgent(state, agent.id);
  const level = projectPermissions(project ? cards[project.id] : null, state.prefs.permissionsDefault).level;
  const lead = p.lead || leadIds(cards, state.prefs.topLead).has(agent.id);
  const now = useRunsOn(agent, context, open?.which === "model");
  const { offered } = now;
  const toModels = useModels(to?.kind ?? agent.kind, state.machineOf[agent.id] ?? null, !!to);
  // What's waiting for the turn to end is what it will be on.
  const waiting = waitingSwitch(state.queue[agent.id] ?? []);
  const menu = modelMenu({
    kind: agent.kind,
    offered,
    model: waiting.model ?? now.model,
    ran: waiting.model ? null : now.ran,
    effort: waiting.effort ?? now.effort,
  });
  const isOn = modelMenu({ kind: agent.kind, ...now });
  const close = () => {
    setOpen(null);
    setTo(null);
    p.box.current?.focus();
  };
  // A thread that goes to wait on you, or its machine out of reach, shuts it.
  useEffect(() => {
    if (!p.blocked) return;
    setOpen(null);
    setTo(null);
  }, [p.blocked]);

  // Read before the menu opens, so it doesn't grow under the pointer, and
  // again as it does: a CLI may have reached its limit since.
  const opened = open?.which === "model";
  useEffect(() => {
    // A lead can switch its own model, but continuing in another agent
    // would create an ordinary thread outside its desk.
    if (lead) return;
    let on = true;
    void choicesFor(agent).then((c) => on && setOthers(c));
    return () => {
      on = false;
    };
  }, [agent.id, agent.kind, opened, lead]);

  let title = "";
  let sub: string | null = null;
  let groups: Group[] = [];
  let footer: string[] = [];
  let hint: string | null = null;
  let go: Go | undefined;
  if (open?.which === "mode" && project) {
    title = `Mode for ${project.name}`;
    sub = "Every thread in the project follows it.";
    groups = [{ head: null, rows: modeRows(agent.kind, level).map((r) => ({ ...r, pick: () => void setMode(project, r.id) })) }];
  } else if (open?.which === "model" && to) {
    const l = launchFor(to.kind, others.settings, null, to.picked);
    const starts = startMenu(to.kind, l, toModels);
    const words = continueWords(agent.name, to.kind, agent.status === "running");
    title = words.title;
    sub = `${words.body}${!starts && l.model ? ` It runs on ${startWords(l)}.` : ""}`;
    groups = starts ? startGroups(starts, toModels, l, to.picked, (picked) => setTo({ ...to, picked })) : [];
    go = {
      label: words.yes,
      back: () => setTo(null),
      run: () => {
        const why = continueReason(state, loadStuck(), agent);
        void continueThread(agent, to.kind, why?.why ?? "asked", why?.reason, to.picked).catch((e) => flash(e instanceof Error ? e.message : String(e)));
      },
    };
  } else if (open?.which === "model") {
    const on = [...(isOn?.models ?? []), ...(isOn?.efforts ?? [])].filter((r) => r.current).map((r) => r.id);
    // Codex drops the effort with the model unless it's told it again.
    const keep = (id: string) => {
      const effort = agent.kind === "codex" ? fitEffort(offered.find((m) => m.id === id)?.efforts ?? [], waiting.effort ?? now.asked) : null;
      return effort ? { effort } : {};
    };
    const pick = (c: Change, label: string, r: MenuRow): Pickable => ({
      ...r,
      // A setting for new threads isn't this thread's, so no tick would move.
      stay: !!menu?.live,
      pick: () => {
        const run = () => switchThread(agent, c, label, on.includes(r.id));
        void (lead ? inOrder(agent.id, run) : run());
      },
      ask: on.includes(r.id) ? undefined : needsConfirm(c, !!menu?.live, open.g?.pct ?? null) ? confirmWords(agent.name, label, open.g!.pct!) : undefined,
    });
    title = `${agent.name} runs on ${now.ran || now.model ? modelName(now.ran ?? now.model!) : "the default model"}`;
    groups = [
      { head: "Model", tight: true, search: true, rows: (menu?.models ?? []).map((r) => pick({ what: "model", value: r.id, ...keep(r.id) }, r.label, r)) },
      { head: "Effort", scale: true, none: menu?.noEffort, rows: (menu?.efforts ?? []).map((r) => pick({ what: "effort", value: r.id }, r.id, r)) },
      {
        head: ELSEWHERE,
        aside: SAME_CHECKOUT,
        tight: true,
        apart: true,
        rows: agentRows(lead ? [] : others.choices).map((r) => ({
          ...r,
          agent: r.id,
          stay: true,
          pick: () => setTo({ kind: r.id, picked: {} }),
        })),
      },
    ].filter((g) => g.rows.length || g.none);
    footer = waiting.model || waiting.effort ? [waitingWords(agent.status === "running"), ...(menu?.footer.slice(1) ?? [])] : (menu?.footer ?? []);
    hint = menu?.hint ?? null;
  }

  return (
    <>
      <ComposerStrip
        agent={agent}
        context={context}
        lead={lead}
        onMode={project && !lead ? (at) => setOpen({ which: "mode", at: at.getBoundingClientRect(), g: null }) : undefined}
        onModel={(menu || others.choices.length > 0) && !p.blocked ? (at, g) => setOpen({ which: "model", at: at.getBoundingClientRect(), g }) : undefined}
      />
      {open && (groups.length > 0 || go) && <StripMenu key={to?.kind ?? ""} at={open.at} below={menuBelow(open.at, window.innerHeight)} title={title} sub={sub} bare={open.which === "model" && !to} go={go} groups={groups} footer={footer} hint={hint} onClose={close} />}
    </>
  );
}

/** What the menu's picks are for, when they're for something it then does:
 *  a button at its foot, which ↵ presses, and the way back. */
type Go = { label: string; run: () => void; back: () => void };

/** The menu over the strip: rows with their lines and keys, and the
 *  question a row asks before it's picked, kept inside the window above
 *  where it opened (it scrolls when that's short). `bare` leaves the title
 *  to the button it opened from. New task's model choice opens it too
 *  (StartModel.tsx). */
export function StripMenu(p: {
  /** Open under where it was opened from, not over it (New task's run line). */
  below?: boolean;
  /** Over a marked moment's card, which sits above the app's own menus. */
  over?: boolean;
  at: DOMRect;
  title: string;
  sub: string | null;
  bare?: boolean;
  groups: Group[];
  footer: string[];
  hint?: string | null;
  go?: Go;
  /** The checked row can still be an explicit choice over a default. */
  pickCurrent?: boolean;
  onClose: () => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [older, setOlder] = useState(false);
  // What's listed of each group: a search's matches, or its rows with the
  // older ones under a fold.
  const groups = p.groups.map((g): Group => {
    if (!g.search) return g;
    const l = listedRows(g.rows, query, older);
    const fold: Pickable = { id: MORE, key: "", label: older ? "Fewer models" : `More models (${l.more})`, line: "", current: false, note: null, stay: true, pick: () => setOlder(!older) };
    return { ...g, rows: [...l.rows, ...(l.more ? [fold] : []), ...l.older] };
  });
  const search = p.groups.some((g) => g.search && g.rows.length >= SEARCH_FROM);
  const rows = groups.flatMap((g) => g.rows);
  const [hover, setHover] = useState(() => Math.max(p.go ? -1 : 0, rows.findIndex((r) => r.current)));
  const [asking, setAsking] = useState<Pickable | null>(null);
  const [left, setLeft] = useState(p.at.left);
  const { onClose, go } = p;
  const start = () => {
    onClose();
    go?.run();
  };

  useLayoutEffect(() => {
    const w = el.current?.offsetWidth ?? 0;
    setLeft(Math.max(8, Math.min(p.at.left - 8, window.innerWidth - w - 8)));
  }, [p.at]);
  useLayoutEffect(() => (box.current ?? el.current)?.focus(), [p.at, search]);
  // The arrows can go past what the list shows.
  useEffect(() => void el.current?.querySelector(".strip-row.is-hover")?.scrollIntoView({ block: "nearest" }), [hover]);
  // A clicked row goes as its question comes up, and the focus with it: the
  // menu takes it back, so ↵ and Esc answer.
  useLayoutEffect(() => {
    if (asking) el.current?.focus();
    else box.current?.focus();
  }, [asking]);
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

  const choose = (r: Pickable | undefined) => {
    if (!r || r.off) return;
    if (r.current) {
      if (go) return;
      if (p.pickCurrent) r.pick();
      return onClose();
    }
    if (r.ask && asking !== r) return setAsking(r);
    if (r.stay) setAsking(null);
    else onClose();
    r.pick();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      if (asking) setAsking(null);
      else if (go) go.back();
      else onClose();
    } else if (e.key === "Tab") onClose();
    else if (asking) {
      if (e.key === "Enter") choose(asking);
      else return;
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const key = e.key;
      const sideways = key === "ArrowLeft" || key === "ArrowRight";
      if (sideways && search && !groups.some((g) => g.scale && g.rows.includes(rows[hover]))) return e.stopPropagation();
      // While searching, the arrows stay on what was found.
      const shape = (query.trim() ? groups.filter((g) => g.search) : groups).map((g) => ({ rows: g.rows.length, scale: g.scale, current: Math.max(0, g.rows.findIndex((r) => r.current)) }));
      setHover((h) => (h < 0 && go && !query.trim() ? 0 : moveHover(shape, h, key)));
    } else if (e.key === "Enter" && go && !query.trim() && (rows[hover]?.current ?? true)) start();
    else if (e.key === "Enter" || (e.key === " " && !search)) choose(rows[hover]);
    else if (search) {
      // Typing goes to the search box, wherever the focus is.
      if (e.key.length === 1) box.current?.focus();
      return e.stopPropagation();
    } else {
      const r = rows.find((x) => x.key === e.key);
      if (!r) return;
      choose(r);
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const group = (g: Group) => (
    <div key={g.head ?? "rows"} role="group" aria-label={g.head ?? undefined} className={g.tight ? "strip-tight" : undefined}>
      {g.search && search ? (
        <div className="strip-search">
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3 3" />
          </svg>
          <input
            ref={box}
            type="text"
            placeholder="Search models"
            aria-label="Search models"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              const q = e.target.value;
              setQuery(q);
              const found = listedRows(p.groups.flatMap((x) => (x.search ? x.rows : [])), q, older).rows;
              setHover(q.trim() ? (found.length ? 0 : -1) : Math.max(0, found.findIndex((r) => r.current)));
            }}
          />
        </div>
      ) : (
        g.head &&
        !(g.scale && g.rows.length) && (
          <div className="strip-menu-group">
            <span>{g.head}</span>
            {g.aside && <span className="strip-aside">{g.aside}</span>}
          </div>
        )
      )}
      {g.scale && (g.rows.length ? <EffortSteps head={g.head} rows={g.rows} from={rows.indexOf(g.rows[0])} hover={hover} onHover={setHover} onPick={choose} /> : <p className="strip-none">{g.none}</p>)}
      <div className={g.search ? "strip-models" : undefined}>
        {g.search && !g.rows.length && <p className="strip-none">No models match.</p>}
        {(g.scale ? [] : g.rows).map((r) => {
          const i = rows.indexOf(r);
          return (
            <button
              key={r.id}
              type="button"
              role={r.id === MORE ? "menuitem" : "menuitemradio"}
              aria-checked={r.id === MORE ? undefined : r.current}
              aria-expanded={r.id === MORE ? older : undefined}
              aria-disabled={r.off}
              tabIndex={-1}
              className={`strip-row${r.id === MORE ? " is-more" : ""}${i === hover ? " is-hover" : ""}${r.free ? " is-free" : ""}${r.off ? " is-off" : ""}`}
              // Moved, not entered: a list that changes under a still pointer
              // keeps the highlight the keys gave it.
              onMouseMove={() => i !== hover && setHover(i)}
              onClick={() => {
                setHover(i);
                choose(r);
              }}
            >
              <span className="strip-row-tick" aria-hidden>
                {r.current ? "✓" : ""}
              </span>
              {r.agent && (
                <span className="strip-row-agent" aria-hidden>
                  <AgentIcon agent={{ kind: r.agent, custom_harness: null }} size={14} />
                </span>
              )}
              <span className="strip-row-text">
                <span className="strip-row-label">{r.label}</span>
                {r.line && <span className="strip-row-line">{r.line}</span>}
                {r.note && !g.tight && <span className="strip-row-note">{r.note}</span>}
              </span>
              {r.key && <kbd className="strip-row-key">{r.key}</kbd>}
              {r.id === MORE && <span className={`strip-row-fold${older ? " is-open" : ""}`} aria-hidden>›</span>}
            </button>
          );
        })}
      </div>
    </div>
  );

  return createPortal(
    <div
      ref={el}
      className={`menu strip-menu${p.over ? " is-over" : ""}`}
      role="menu"
      aria-label={p.title}
      tabIndex={-1}
      style={
        p.below
          ? { left, top: p.at.bottom + 4, maxHeight: Math.max(160, window.innerHeight - p.at.bottom - 12) }
          : { left, bottom: window.innerHeight - p.at.top + 6, maxHeight: Math.max(160, p.at.top - 14) }
      }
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
              {asking.ask.yes ?? "Switch"} <kbd>↵</kbd>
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
          {groups.filter((g) => !g.apart).map(group)}
          {p.footer.length > 0 && (
            <div className="strip-menu-foot" title={p.hint ?? undefined}>
              {p.footer.map((f) => (
                <p key={f}>{f}</p>
              ))}
            </div>
          )}
          {groups.filter((g) => g.apart).map(group)}
          {go && (
            <div className="strip-ask-buttons">
              <button type="button" className="btn" onClick={go.back}>
                Back
              </button>
              <button type="button" className="btn btn-primary" onClick={start}>
                {go.label} <kbd>↵</kbd>
              </button>
            </div>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
