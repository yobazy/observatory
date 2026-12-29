// The things on the desk are handles on real conversations and saved
// previews. Moving one never edits a workspace or starts an agent.
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { arrange, clamp, firstUp, geometry, readPositions, type Point, type Positions } from "../nebula/fluid";
import { itemsHolding, itemsIn, useItemFacts } from "../nebula/itemsNow";
import { harnessLabel } from "../nebula/status";
import { speaker, standingNow } from "../nebula/standingNow";
import { getState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { useThreadIndex } from "../nebula/threadIndex";
import { resumesAt, workspacesIn, type Workspace } from "../nebula/workspaces";
import { showIn, arrangementOf } from "../nebula/splitsStore";
import { cardsOf } from "../nebula/splits";
import { goToThread, openedNow, openWorkspace, useOpened } from "../nebula/workspaceStore";
import { openItem } from "../nebula/workspaceDock";
import { itemLabel, itemLocation, type WorkspaceItem } from "../nebula/workspaceItems";
import { StateWord, UnreadDot } from "./StateWord";
import { openFrom } from "./fluidMotion";
import { useLook } from "./fluidDesign";
import { FluidArt } from "./FluidArt";

type Thing = {
  id: string; name: string; hint: string; waiting?: boolean; thread: string; agent?: Agent; item?: WorkspaceItem; open: () => void;
};
type Grab = { pointer: number; id: string; from: Point; origin: Point; now?: Point; over?: boolean };

const pages = new Map<string, number>();
const storageKey = (scope: string) => "observatory.fluid.place." + scope;
function load(scope: string) {
  try {
    return readPositions(localStorage.getItem(storageKey(scope)));
  } catch { return {}; }
}

export function openFluidThread(a: Agent) {
  goToThread(a.id);
  const cards = cardsOf(arrangementOf(a.worktree_id).root);
  if (cards.length === 1 && cards[0].view === "terminal" && !cards[0].thread) showIn(cards[0].id, "read");
}

/** Back in a workspace, on the thread you had open there; its page when it
 *  has none. Its work is in front as you left it (FluidDesk.tsx). */
export function openFluidWorkspace(id: string) {
  const s = getState();
  const ws = workspacesIn(s.prefs).find((w) => w.id === id);
  const a = ws && resumesAt(s, ws, openedNow(id));
  if (a && !a.archived) openFluidThread(a);
  else openWorkspace(id);
}

export function FluidBoard({ scope, agents, ws }: { scope: string; agents: Agent[]; ws?: Workspace }) {
  const state = useAppState();
  const index = useThreadIndex();
  const opened = useOpened();
  useItemFacts();
  const last = ws && resumesAt(state, ws, opened[ws.id]?.thread);
  const items = ws ? itemsHolding(state, agents).map(({ item }) => item) : itemsIn(state, agents);
  const threads: Thing[] = items.map((item) => {
    const agent = speaker(item);
    const waiting = standingNow(agent) === "needs";
    const a = waiting ? agent : item.opens;
    const line = index[a.id];
    const hint = (line && line.at === a.status_changed_at && line.summary) || a.recent_prompts.at(-1)?.text || "";
    return {
      id: "thread-" + item.lead.id, name: item.lead.name, agent, waiting, thread: a.id,
      hint: [a.name !== item.lead.name ? a.name : "", hint].filter(Boolean).join(" · "),
      open: () => openFluidThread(a),
    };
  }).sort((a, b) => Number(b.waiting) - Number(a.waiting) || firstUp(a.agent, b.agent));
  // Don't store file paths or URLs in placement preferences. A removed
  // preview simply gives its spot to the next preview in the workspace.
  const kept: Thing[] = ws && last ? (ws.items ?? []).map((item, i) => ({
    id: "kept-" + i, thread: last.id, name: itemLabel(item), hint: itemLocation(item), item,
    open() { openFluidThread(last); void openItem(ws.id, last.id, item); },
  })) : [];
  const things = [...threads.slice(0, 1), ...kept.slice(0, 2), ...threads.slice(1), ...kept.slice(2)];
  return <Desk key={scope} scope={scope} things={things} />;
}

function Desk({ scope, things }: { scope: string; things: Thing[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 0, height: 0 });
  const [saved, setSaved] = useState(() => load(scope));
  const [grab, setGrab] = useState<Grab>();
  const [page, turn] = useState(pages.get(scope) ?? 0);
  const [hover, look] = useState<string>();
  const [list, setList] = useState(false);
  const skip = useRef(false);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => resize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const design = useLook();
  const one = design.focus === "one";
  const g = geometry(size.width, size.height);
  if (one) g.count = 1;
  const total = Math.ceil(things.length / g.count);
  const at = Math.max(0, Math.min(total - 1, page));
  const start = at * g.count;
  const slice = things.slice(start, start + g.count);
  const keys = slice.map((o) => o.id);
  const points = arrange(g, keys, saved);
  const picked = slice.find((o) => o.id === hover);
  const waiting = things.filter((o) => o.waiting).length;
  function changePage(next: number) {
    setGrab(undefined);
    look(undefined);
    turn(next);
    pages.set(scope, next);
  }
  function save(next: Positions) {
    setSaved(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(storageKey(scope), JSON.stringify(next));
      else localStorage.removeItem(storageKey(scope));
    } catch { /* Placement still works until leaving the desk. */ }
  }
  function move(id: string, position: Point) {
    const relative = (p: Point) => ({
      x: clamp(p.x / Math.max(1, g.width - g.w)), y: clamp(p.y / Math.max(1, g.height - g.h)),
    });
    const next = Object.fromEntries(things.filter((t) => saved[t.id]).map((t) => [t.id, saved[t.id]]));
    next[id] = relative(position);
    arrange(g, keys, next, id).forEach((p, i) => { next[keys[i]] = relative(p); });
    save(next);
  }
  function dragged(e: PointerEvent<HTMLButtonElement>) {
    if (!grab || grab.pointer !== e.pointerId || grab.id !== e.currentTarget.dataset.object) return;
    const dx = e.clientX - grab.from.x, dy = e.clientY - grab.from.y;
    if (!grab.now && Math.hypot(dx, dy) < 6) return;
    const now = {
      x: Math.max(0, Math.min(g.width - g.w, grab.origin.x + dx)),
      y: Math.max(0, Math.min(g.height - g.h, grab.origin.y + dy)),
    };
    const distance = (p: Point) => Math.hypot(p.x - (g.width - g.w) / 2, p.y - (g.height - g.h) / 2);
    const radius = Math.min(68, g.width / 9);
    const field = box.current!.getBoundingClientRect();
    const toCenter = Math.hypot(e.clientX - field.x - field.width / 2, e.clientY - field.y - field.height / 2);
    return { ...grab, now, over: distance(grab.origin) > radius && Math.min(distance(now), toCenter) <= radius };
  }
  function object(o: Thing, i: number) {
    const held = grab?.id === o.id;
    const point = (held && grab.now) || points[i];
    return (
      <button type="button" key={o.id} className="fluid-object" data-grab={held || undefined} data-object={o.id}
        style={list ? undefined : { width: g.w, height: g.h, transform: `translate(${point.x}px,${point.y}px)` }}
        title={o.hint || o.name}
        onFocus={() => look(o.id)} onBlur={() => look(undefined)}
        onMouseEnter={() => look(o.id)} onMouseLeave={() => look(undefined)}
        onPointerDown={(e) => {
          if (list || e.button !== 0 || !e.isPrimary) return;
          skip.current = false;
          e.currentTarget.setPointerCapture(e.pointerId);
          setGrab({ pointer: e.pointerId, id: o.id, origin: point, from: { x: e.clientX, y: e.clientY } });
        }}
        onPointerMove={(e) => {
          const next = dragged(e);
          if (next) setGrab(next);
        }}
        onPointerCancel={() => setGrab(undefined)}
        onPointerUp={(e) => {
          if (!held || grab.pointer !== e.pointerId) return;
          // WebKit can coalesce the last moves. Use the release point
          // even if the last frame still showed the object in transit.
          const drop = dragged(e);
          setGrab(undefined);
          skip.current = !!drop;
          if (drop?.over) openFrom(e.currentTarget, scope, o.thread, o.open);
          else if (drop) move(o.id, drop.now);
        }}
        onLostPointerCapture={() => { if (held) setGrab(undefined); }}
        onKeyDown={(e) => {
          if (list || !e.shiftKey || !e.key.startsWith("Arrow")) return;
          e.preventDefault();
          move(o.id, { x: point.x + (e.key === "ArrowLeft" ? -24 : e.key === "ArrowRight" ? 24 : 0),
            y: point.y + (e.key === "ArrowUp" ? -24 : e.key === "ArrowDown" ? 24 : 0) });
        }}
        onClick={(e) => {
          if (!e.detail || !skip.current) openFrom(e.currentTarget, scope, o.thread, o.open);
          skip.current = false;
        }}>
        <FluidArt name={o.name} item={o.item} />
        <span className="fluid-caption">
          <strong>{o.name}</strong>
          <small>{o.agent ? <><UnreadDot agent={o.agent} /><StateWord agent={o.agent} /> · {harnessLabel(o.agent)}</> :
            o.item?.kind === "site" ? "Open website" : "Open file"}</small>
        </span>
      </button>
    );
  }
  return (
    <section className="fluid-board" data-scope={scope} style={{ "--fluid-art": design.art + "%" } as React.CSSProperties} aria-label="Work in focus">
      <div className="fluid-pager">
        <button type="button" className="link-btn" aria-pressed={list} onClick={() => setList(!list)}>{list ? "Show objects" : "List all"} ({things.length})</button>
        {!list && total > 1 && <>
          <button type="button" className="icon-btn" aria-label="Previous objects" disabled={!at} onClick={() => changePage(at - 1)}>‹</button>
          <span aria-live="polite">{start + 1}–{start + slice.length}</span>
          <button type="button" className="icon-btn" aria-label="Next objects" disabled={at + 1 === total} onClick={() => changePage(at + 1)}>›</button>
        </>}
        {!!waiting && <span className="fluid-waiting">{waiting} {design.header === "quiet" ? "awaiting reply" : waiting === 1 ? "needs you" : "need you"}</span>}
        {!list && !!Object.keys(saved).length && <button type="button" className="link-btn" onClick={() => save({})}>Reset positions</button>}
      </div>
      <div className={list ? "fluid-field is-list" : "fluid-field"} ref={box}>
        {!things.length ? <p>No active threads here yet.</p> : list ? things.map(object) : g.width > 0 && slice.map(object)}
        {grab?.over && <span className="fluid-drop">Release to open</span>}
      </div>
      <div className="fluid-tip">{list ? "Choose a thread or preview" : picked?.hint || "Click to open · Drag to move or pull to the center to open · Shift + arrows to move"}</div>
    </section>
  );
}
