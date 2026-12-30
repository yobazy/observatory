// The things on the desk are handles on real conversations and saved
// previews. Moving one never edits a workspace or starts an agent.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { arrange, dropped, firstUp, geometry, give, readPositions, type Point, type Positions } from "../nebula/fluid";
import { itemsHolding, itemsIn, useItemFacts } from "../nebula/itemsNow";
import { harnessLabel } from "../nebula/status";
import { speaker, standingNow } from "../nebula/standingNow";
import { getState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { useThreadIndex } from "../nebula/threadIndex";
import { entersAt, leadOf } from "../nebula/workspaceLead";
import { resumesAt, workspacesIn, type Workspace } from "../nebula/workspaces";
import { showIn, arrangementOf } from "../nebula/splitsStore";
import { cardsOf } from "../nebula/splits";
import { goToThread, openedNow, openWorkspace, useOpened } from "../nebula/workspaceStore";
import { openItem } from "../nebula/workspaceDock";
import { itemLabel, itemLocation, type WorkspaceItem } from "../nebula/workspaceItems";
import { StateWord, UnreadDot } from "./StateWord";
import { openFrom } from "./fluidMotion";
import { useLook } from "./fluidDesign";
import { reducedMotion } from "../nebula/reducedMotion";
import { ContextMenu, type MenuItem } from "./Menu";
import { FluidArt } from "./FluidArt";
import { FluidDoing } from "./FluidDoing";

type Thing = {
  id: string; name: string; hint: string; waiting?: boolean; thread: string; agent?: Agent; item?: WorkspaceItem; open: () => void;
};
type Grab = { pointer: number; id: string; from: Point; origin: Point; now?: Point; over?: boolean };

const pages = new Map<string, number>();
/** Which boards were left as a list, or on what needs you. */
const looks = new Map<string, { list: boolean; filtered: boolean }>();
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

/** Into a workspace: to its lead, else the thread you had open there; its
 *  page when it has none. Its work is in front as you left it (FluidDesk.tsx). */
export function openFluidWorkspace(id: string) {
  const s = getState();
  const ws = workspacesIn(s.prefs).find((w) => w.id === id);
  const a = ws && entersAt(s, ws, openedNow(id));
  if (a && !a.archived) openFluidThread(a);
  else openWorkspace(id);
}

interface BoardHeader {
  trail?: ReactNode;
  primary?: ReactNode;
  actions?: MenuItem[];
  next?: ReactNode;
}

export function FluidBoard({ scope, agents, ws, ...header }: BoardHeader & { scope: string; agents: Agent[]; ws?: Workspace }) {
  const state = useAppState();
  const index = useThreadIndex();
  const opened = useOpened();
  useItemFacts();
  const last = ws && resumesAt(state, ws, opened[ws.id]?.thread);
  const items = ws ? itemsHolding(state, agents).map(({ item }) => item) : itemsIn(state, agents);
  const lead = ws && leadOf(state, ws)?.id;
  const threads: Thing[] = items.map((item) => {
    const agent = speaker(item);
    const waiting = standingNow(agent) === "needs";
    const a = waiting ? agent : item.opens;
    const line = index[a.id];
    const hint = (line && line.at === a.status_changed_at && line.summary) || a.recent_prompts.at(-1)?.text || "";
    return {
      id: "thread-" + item.lead.id, name: item.lead.name, agent, waiting, thread: a.id,
      hint: [item.lead.id === lead ? "Lead" : "", a.name !== item.lead.name ? a.name : "", hint].filter(Boolean).join(" · "),
      open: () => openFluidThread(a),
    };
  }).sort((a, b) => Number(b.waiting) - Number(a.waiting) || Number(b.id === "thread-" + lead) - Number(a.id === "thread-" + lead) || firstUp(a.agent, b.agent));
  // Don't store file paths or URLs in placement preferences. A removed
  // preview simply gives its spot to the next preview in the workspace.
  const kept: Thing[] = ws && last ? (ws.items ?? []).map((item, i) => ({
    id: "kept-" + i, thread: last.id, name: itemLabel(item), hint: itemLocation(item), item,
    open() { openFluidThread(last); void openItem(ws.id, last.id, item); },
  })) : [];
  const things = [...threads.slice(0, 1), ...kept.slice(0, 2), ...threads.slice(1), ...kept.slice(2)];
  return <Desk key={scope} scope={scope} things={things} {...header} />;
}

function Desk({ scope, things, trail, primary, actions = [], next }: BoardHeader & { scope: string; things: Thing[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 0, height: 0 });
  const [saved, setSaved] = useState(() => load(scope));
  const [grab, setGrab] = useState<Grab>();
  const [page, turn] = useState(pages.get(scope) ?? 0);
  const [hover, look] = useState<string>();
  const [list, setList] = useState(looks.get(scope)?.list ?? false);
  const [filtered, filter] = useState(looks.get(scope)?.filtered ?? false);
  useEffect(() => void looks.set(scope, { list, filtered }), [scope, list, filtered]);
  const [filteredPage, turnFiltered] = useState(0);
  const skip = useRef(false);
  /** Where what's held is drawn. Moved straight on its element: drawing the
   *  whole board for every move left it behind the pointer. */
  const drawn = useRef<Point | null>(null);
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
  const waiting = things.filter((o) => o.waiting);
  const visible = filtered ? waiting : things;
  const total = Math.ceil(visible.length / g.count);
  const at = Math.max(0, Math.min(total - 1, filtered ? filteredPage : page));
  const start = at * g.count;
  // What doesn't fit goes on another screenful, further down the same field.
  const screens = Array.from({ length: total }, (_, i) => visible.slice(i * g.count, (i + 1) * g.count));
  const picked = visible.find((o) => o.id === hover);
  useLayoutEffect(() => {
    if (g.height) box.current!.scrollTop = list ? 0 : at * g.height;
    // Only when what it's measured by changes: your own scrolling sets `at`.
  }, [g.height, g.count, filtered, list]);
  const menu = [...actions];
  if (Object.keys(saved).length) menu.push({ label: "Reset positions", separated: !!menu.length, run: () => save({}) });
  function toggleFilter() {
    turnFiltered(0);
    filter(!filtered);
    look(undefined);
  }
  function scrolled() {
    if (list || !g.height) return;
    const next = Math.round(box.current!.scrollTop / g.height);
    if (next === (filtered ? filteredPage : page)) return;
    if (filtered) return turnFiltered(next);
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
  function goTo(next: number) {
    box.current!.scrollTo({ top: next * g.height, behavior: reducedMotion() ? "auto" : "smooth" });
  }
  function move(id: string, position: Point, keys: string[]) {
    const kept = Object.fromEntries(things.filter((t) => saved[t.id]).map((t) => [t.id, saved[t.id]]));
    save(dropped(g, keys, kept, id, position));
  }
  function dragged(e: PointerEvent<HTMLButtonElement>) {
    if (!grab || grab.pointer !== e.pointerId || grab.id !== e.currentTarget.dataset.object) return;
    const dx = e.clientX - grab.from.x, dy = e.clientY - grab.from.y;
    if (!grab.now && Math.hypot(dx, dy) < 6) return;
    const at = { x: grab.origin.x + dx, y: grab.origin.y + dy };
    const now = {
      x: Math.max(0, Math.min(g.width - g.w, at.x)),
      y: Math.max(0, Math.min(g.height - g.h, at.y)),
    };
    drawn.current = { x: now.x + give(at.x - now.x), y: now.y + give(at.y - now.y) };
    const distance = (p: Point) => Math.hypot(p.x - (g.width - g.w) / 2, p.y - (g.height - g.h) / 2);
    const radius = Math.min(68, g.width / 9);
    const field = e.currentTarget.parentElement!.getBoundingClientRect();
    const toCenter = Math.hypot(e.clientX - field.x - field.width / 2, e.clientY - field.y - field.height / 2);
    return { ...grab, now, over: distance(grab.origin) > radius && Math.min(distance(now), toCenter) <= radius };
  }
  /** React only knows where it last drew it, so where it goes is said here too. */
  function letGo(el: HTMLElement, { x, y }: Point) {
    el.style.transform = `translate(${x}px,${y}px)`;
    drawn.current = null;
    setGrab(undefined);
  }
  function object(o: Thing, place: Point = { x: 0, y: 0 }, keys: string[] = []) {
    const held = grab?.id === o.id;
    const point = (held && drawn.current) || place;
    return (
      <button type="button" key={o.id} className="fluid-object" data-grab={held || undefined} data-object={o.id}
        style={list ? undefined : { width: g.w, height: g.h, transform: `translate(${point.x}px,${point.y}px)` }}
        title={o.hint || o.name}
        onFocus={() => look(o.id)} onBlur={() => look(undefined)}
        onMouseEnter={() => look(o.id)} onMouseLeave={() => look(undefined)}
        onPointerDown={(e) => {
          if (list || e.button !== 0 || !e.isPrimary) return;
          skip.current = false;
          drawn.current = null;
          e.currentTarget.setPointerCapture(e.pointerId);
          setGrab({ pointer: e.pointerId, id: o.id, origin: point, from: { x: e.clientX, y: e.clientY } });
        }}
        onPointerMove={(e) => {
          const next = dragged(e);
          if (!next) return;
          const { x, y } = drawn.current!;
          e.currentTarget.style.transform = `translate(${x}px,${y}px)`;
          if (!grab!.now || next.over !== grab!.over) setGrab(next);
        }}
        onPointerCancel={(e) => { if (held) letGo(e.currentTarget, place); }}
        onPointerUp={(e) => {
          if (!held || grab.pointer !== e.pointerId) return;
          // WebKit can coalesce the last moves. Use the release point
          // even if the last frame still showed the object in transit.
          const drop = dragged(e);
          letGo(e.currentTarget, drop?.now ?? place);
          skip.current = !!drop;
          if (drop?.over) openFrom(e.currentTarget, scope, o.thread, o.open);
          else if (drop) move(o.id, drop.now, keys);
        }}
        onLostPointerCapture={(e) => { if (held) letGo(e.currentTarget, place); }}
        onKeyDown={(e) => {
          if (list || !e.shiftKey || !e.key.startsWith("Arrow")) return;
          e.preventDefault();
          move(o.id, { x: point.x + (e.key === "ArrowLeft" ? -24 : e.key === "ArrowRight" ? 24 : 0),
            y: point.y + (e.key === "ArrowUp" ? -24 : e.key === "ArrowDown" ? 24 : 0) }, keys);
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
        {o.agent && <FluidDoing agent={o.agent} inView={list || !!screens[at]?.includes(o)} />}
      </button>
    );
  }
  function screen(slice: Thing[], n: number) {
    const keys = slice.map((o) => o.id);
    const points = arrange(g, keys, saved);
    return (
      <div className="fluid-screen" key={n} data-on={n === at || undefined} style={{ height: g.height }}>
        {slice.map((o, i) => object(o, points[i], keys))}
        {grab?.over && keys.includes(grab.id) && <span className="fluid-drop">Release to open</span>}
      </div>
    );
  }
  return (
    <section className="fluid-board" data-scope={scope} style={{ "--fluid-art": design.art + "%" } as React.CSSProperties} aria-label="Work in focus">
      <div className="fluid-scope">
        {trail ?? <strong>Work in focus</strong>}
        <div className="fluid-controls">
          {primary}
          {(!!waiting.length || filtered) && (
            <button type="button" className="fluid-waiting" aria-pressed={filtered} onClick={toggleFilter}
              title={filtered ? "Show all work" : "Only threads that need you"}>
              {waiting.length} here {waiting.length === 1 ? "needs you" : "need you"}
              {filtered && <span aria-hidden="true"> ×</span>}
            </button>
          )}
          <button type="button" className="fluid-view" aria-pressed={list} aria-label="List view"
            title={list ? "Show objects" : "Show list"} onClick={() => setList(!list)}>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              {list ? <><circle cx="5" cy="5" r="3" /><circle cx="11" cy="11" r="3" /></>
                : <path d="M2 3h.5M6 3h8M2 8h.5M6 8h8M2 13h.5M6 13h8" />}
            </svg>
            <span>{list ? "Objects" : "List"}</span>
          </button>
          {!!menu.length && <More items={menu} />}
        </div>
      </div>
      <div className={list ? "fluid-field is-list" : total > 1 ? "fluid-field is-more" : "fluid-field"} ref={box} onScroll={scrolled}>
        {!visible.length ? <p>{filtered ? "Nothing needs you right now." : "No active threads here yet."}</p>
          : list ? visible.map((o) => object(o)) : g.width > 0 && screens.map(screen)}
      </div>
      <div className="fluid-footer">
        {next && !picked?.hint ? next : <div className="fluid-tip">
          {list ? "Choose a thread or preview" : picked?.hint || "Click or pull to the center to open · Drag or Shift + arrows to move"}
        </div>}
        {!list && total > 1 && <div className="fluid-pager">
          <button type="button" className="icon-btn" aria-label="Previous objects" disabled={!at} onClick={() => goTo(at - 1)}>↑</button>
          <span aria-live="polite">{start + 1}–{Math.min(start + g.count, visible.length)} of {visible.length}</span>
          <button type="button" className="icon-btn" aria-label="Next objects" disabled={at + 1 === total} onClick={() => goTo(at + 1)}>↓</button>
        </div>}
      </div>
    </section>
  );
}

function More({ items }: { items: MenuItem[] }) {
  const [at, show] = useState<DOMRect>();
  const wasOpen = useRef(false);
  return <>
    <button type="button" className="fluid-more" aria-label="More board actions" title="More board actions"
      aria-haspopup="menu" aria-expanded={!!at}
      onPointerDown={() => { wasOpen.current = !!at; }}
      onClick={(e) => {
        show(e.detail && wasOpen.current ? undefined : e.currentTarget.getBoundingClientRect());
        wasOpen.current = false;
      }}>⋯</button>
    {at && <ContextMenu label="Board actions" items={items} x={at.right - 200} y={at.bottom + 4}
      above={at.top - 4} onClose={() => show(undefined)} />}
  </>;
}
