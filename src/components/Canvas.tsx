// The main pane as cards side by side (splits.ts): each card a hairline
// rounded panel with a 24px header, 6px apart on a canvas a step darker,
// only the focused one lit, a lone one bare. Gutters between them resize;
// a view dragged from the band drops at a card's edge (beside it) or in its
// middle (in its place). Cards lie where calc() puts them, from shares of
// the canvas, so nothing is measured to lay them out. The open thread's
// terminal is one xterm for the app's life (TerminalPane.tsx), laid over
// whichever card shows it rather than mounted inside one.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/renderer/src/assets/terminal.css
// (cards, gaps, the focused card's border, a lone card's hidden border).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getState, flash } from "../nebula/store";
import { cardsOf, dropZone, layout, px, resizeSplit, clampRatio, VIEW_LABEL, type Arrangement, type Box, type Card, type CardView, type Dir, type Edge } from "../nebula/splits";
import { ContextMenu, type MenuItem } from "./Menu";
import { onViewDrop, useViewDrag, type ViewDrag } from "./cardDrag";
import { T } from "../nebula/motion";
import { dur, ease, modalOpen, reducedMotion } from "../nebula/reducedMotion";
import "./canvas.css";

export const GAP = 6;
export const HEAD = 24;
/** Below this pane width, one card at a time. */
export const NARROW_BELOW = 900;

const calc = (l: { f: number; p: number }) => `calc(${(l.f * 100).toFixed(4)}% + ${l.p.toFixed(2)}px)`;
const place = (b: Box): React.CSSProperties => ({ left: calc(b.x), top: calc(b.y), width: calc(b.w), height: calc(b.h) });
const FULL: Box = { x: { f: 0, p: 0 }, y: { f: 0, p: 0 }, w: { f: 1, p: 0 }, h: { f: 1, p: 0 } };

export interface CanvasProps {
  arr: Arrangement;
  /** One card at a time: narrow windows and the phone. */
  narrow: boolean;
  label: string;
  /** Whose arrangement this is (a worktree); a new one isn't a new card. */
  scope?: string;
  /** Laid over card `card`'s body (the open thread's terminal); hidden,
   *  but kept attached, when no card shows it. */
  overlay?: { card: string | null; under: string | null; node: ReactNode };
  body: (card: Card, focused: boolean) => ReactNode;
  title: (card: Card) => ReactNode;
  menu?: (card: Card) => MenuItem[];
  onFocus: (id: string) => void;
  onClose?: (id: string) => void;
  onResize: (path: string, ratio: number) => void;
  onDrop?: (view: CardView, target: string, zone: Edge | "center") => void;
  onSplit?: (edge: Edge) => boolean;
  onMove: (dir: Dir) => string | null;
}

const ARROWS: Record<string, Dir> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

export function Canvas(p: CanvasProps) {
  const root = useRef<HTMLDivElement>(null);
  // A gutter being dragged: its ratio as it goes, saved on letting go.
  const [live, setLive] = useState<{ path: string; ratio: number } | null>(null);
  const shown = live ? resizeSplit(p.arr, live.path, live.ratio) : p.arr;
  const cards = cardsOf(shown.root);
  const lone = cards.length === 1 || p.narrow;
  const { cards: boxes, gutters } = useMemo(
    () => (lone ? { cards: [], gutters: [] } : layout(shown.root, GAP, GAP)),
    [lone, shown.root],
  );
  const focused = cards.find((c) => c.id === shown.focus) ?? cards[0];
  const visible = lone ? [{ card: focused, box: FULL }] : boxes;
  const [menuAt, setMenuAt] = useState<{ card: Card; x: number; y: number } | null>(null);

  // Keyboard focus into a card: its terminal, its picker, its reply, or itself.
  const focusInto = (id: string) =>
    requestAnimationFrame(() => {
      const el = root.current;
      if (!el) return;
      if (p.overlay?.card === id) return el.querySelector<HTMLElement>(".self-term .xterm-helper-textarea")?.focus();
      const card = el.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      const inner = card?.querySelector<HTMLElement>(".xterm-helper-textarea, .card-picker button, .rd-scroll, .ftree input, .fpv");
      (inner ?? card)?.focus({ preventScroll: true });
    });

  // ⌘D splits right, ⇧⌘D down; ⌥⌘ and an arrow goes to the card that way.
  const keys = useRef(p);
  keys.current = p;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || getState().view !== "sessions") return;
      // Not behind a dialog, the palette or a menu.
      if (modalOpen()) return;
      const k = keys.current;
      if (e.code === "KeyD" && !e.altKey && k.onSplit) {
        e.preventDefault();
        e.stopPropagation();
        if (k.narrow) return flash("Widen the window to put cards side by side");
        if (!k.onSplit(e.shiftKey ? "bottom" : "right")) flash("Four cards at most. Close one to split again");
        return;
      }
      const dir = e.altKey && !e.shiftKey ? ARROWS[e.key] : undefined;
      if (!dir || k.narrow) return;
      e.preventDefault();
      e.stopPropagation();
      const next = k.onMove(dir);
      if (next) focusInto(next);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new card from ⌘D takes the keyboard (its picker); opening a thread
  // whose worktree has more cards doesn't.
  const count = cards.length;
  const prev = useRef({ count, scope: p.scope });
  useEffect(() => {
    if (count > prev.current.count && p.scope === prev.current.scope) focusInto(shown.focus);
    prev.current = { count, scope: p.scope };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, p.scope]);

  const drag = useViewDrag();
  const target = useDropTarget(root, drag, p.onDrop ? cards.length : 0, p.narrow);
  useEffect(() => {
    if (!p.onDrop) return;
    onViewDrop((d) => {
      const t = dropAt(root.current, d, keys.current.narrow);
      if (t) keys.current.onDrop?.(d.view, t.card, cardsOf(keys.current.arr.root).length >= 4 && t.zone !== "center" ? "center" : t.zone);
    });
    return () => onViewDrop(null);
  }, [!!p.onDrop]);

  useCardMotion(root, p.scope, lone, !!live);

  const overlayBox = p.overlay ? visible.find((v) => v.card.id === (p.overlay!.card ?? p.overlay!.under))?.box ?? visible[0].box : null;
  const overlayOn = !!p.overlay?.card && visible.some((v) => v.card.id === p.overlay!.card);

  return (
    <div ref={root} className={`canvas${lone ? " is-lone" : ""}${drag ? " is-dropping" : ""}`} aria-label={p.label}>
      {visible.map(({ card, box }) => {
        const isFocused = card.id === focused.id;
        return (
          <section
            key={card.id}
            data-card={card.id}
            className={`card card-${card.view}${isFocused && !lone ? " is-focused" : ""}`}
            style={place(box)}
            aria-label={VIEW_LABEL[card.view]}
            tabIndex={-1}
            onPointerDownCapture={() => card.id !== shown.focus && p.onFocus(card.id)}
            onFocusCapture={() => card.id !== shown.focus && p.onFocus(card.id)}
          >
            {!lone && (
              <header className="card-head">
                {p.menu ? (
                  <button
                    className="card-title"
                    aria-haspopup="menu"
                    title="What this card shows, and splitting it"
                    onClick={(e) => {
                      const b = e.currentTarget.getBoundingClientRect();
                      setMenuAt({ card, x: b.left, y: b.bottom + 4 });
                    }}
                  >
                    {p.title(card)}
                    <span className="card-caret" aria-hidden>
                      ▾
                    </span>
                  </button>
                ) : (
                  <span className="card-title">{p.title(card)}</span>
                )}
                <span className="card-gap" />
                {p.onClose && cards.length > 1 && (
                  <button className="icon-btn card-x" aria-label="Close this card" title="Close this card. Its neighbour takes the space" onClick={() => p.onClose!(card.id)}>
                    ×
                  </button>
                )}
              </header>
            )}
            <div className="card-body">{p.body(card, isFocused)}</div>
          </section>
        );
      })}
      {p.overlay && overlayBox && (
        <div
          className={`self-term${overlayOn ? "" : " is-hidden"}`}
          style={lone ? place(FULL) : { ...place(overlayBox), marginTop: HEAD + 1, height: `calc(${calc(overlayBox.h)} - ${HEAD + 2}px)`, marginLeft: 1, width: `calc(${calc(overlayBox.w)} - 2px)` }}
          aria-hidden={!overlayOn}
          onPointerDownCapture={() => overlayOn && p.overlay!.card !== shown.focus && p.onFocus(p.overlay!.card!)}
          onFocusCapture={() => overlayOn && p.overlay!.card !== shown.focus && p.onFocus(p.overlay!.card!)}
        >
          {p.overlay.node}
        </div>
      )}
      {gutters.map((g) => (
        <Gutter
          key={g.path || "root"}
          gutter={g}
          canvas={root}
          ratio={(live?.path === g.path ? live.ratio : null) ?? ratioAt(shown, g.path)}
          onLive={(ratio) => setLive({ path: g.path, ratio })}
          onDone={(ratio) => {
            setLive(null);
            p.onResize(g.path, ratio);
          }}
        />
      ))}
      {drag && target && <DropBox box={dropBox(target, target.zone)} />}
      {drag && (
        <div className="card-ghost" style={{ left: drag.x + 12, top: drag.y + 10 }} aria-hidden>
          {drag.label}
        </div>
      )}
      {menuAt && p.menu && (
        <ContextMenu items={p.menu(menuAt.card)} x={menuAt.x} y={menuAt.y} label="Card" onClose={() => setMenuAt(null)} />
      )}
    </div>
  );
}

function ratioAt(arr: Arrangement, path: string): number {
  let n = arr.root;
  for (const step of path) if ("dir" in n) n = step === "a" ? n.a : n.b;
  return "dir" in n ? n.ratio : 0.5;
}

/** The strip between two cards: drag it, or focus it and use the arrows. */
function Gutter({
  gutter,
  canvas,
  ratio,
  onLive,
  onDone,
}: {
  gutter: ReturnType<typeof layout>["gutters"][number];
  canvas: React.RefObject<HTMLDivElement | null>;
  ratio: number;
  onLive: (r: number) => void;
  onDone: (r: number) => void;
}) {
  const row = gutter.dir === "row";
  return (
    <div
      className={`card-gutter is-${gutter.dir}`}
      style={place(gutter.box)}
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label={row ? "Resize the cards on either side" : "Resize the cards above and below"}
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={15}
      aria-valuemax={85}
      tabIndex={0}
      onPointerDown={(e) => {
        const el = canvas.current;
        if (!el || e.button !== 0) return;
        e.preventDefault();
        const c = el.getBoundingClientRect();
        const span = px(gutter.span, c.width, c.height);
        const at = (ev: PointerEvent | React.PointerEvent) =>
          clampRatio(row ? (ev.clientX - c.left - span.x) / span.w : (ev.clientY - c.top - span.y) / span.h);
        let last = ratio;
        const move = (ev: PointerEvent) => {
          last = at(ev);
          onLive(last);
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          document.body.classList.remove("is-resizing-cards");
          onDone(last);
        };
        document.body.classList.add("is-resizing-cards");
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.03;
        const less = row ? "ArrowLeft" : "ArrowUp";
        const more = row ? "ArrowRight" : "ArrowDown";
        if (e.key !== less && e.key !== more) return;
        e.preventDefault();
        onDone(clampRatio(ratio + (e.key === more ? step : -step)));
      }}
    />
  );
}

// ---- dropping a view ----

interface DropTarget {
  card: string;
  zone: Edge | "center";
  rect: DOMRect;
  canvas: DOMRect;
}

function dropAt(root: HTMLElement | null, d: ViewDrag, narrow: boolean): DropTarget | null {
  if (!root) return null;
  const canvas = root.getBoundingClientRect();
  for (const el of root.querySelectorAll<HTMLElement>("[data-card]:not([data-ghost])")) {
    const r = el.getBoundingClientRect();
    if (d.x < r.left || d.x > r.right || d.y < r.top || d.y > r.bottom) continue;
    const zone = narrow ? "center" : dropZone((d.x - r.left) / r.width, (d.y - r.top) / r.height);
    return { card: el.dataset.card!, zone, rect: r, canvas };
  }
  return null;
}

/** Where a drag would land now: in the middle only, with four cards or one at a time. */
function useDropTarget(root: React.RefObject<HTMLDivElement | null>, drag: ViewDrag | null, cards: number, narrow: boolean): DropTarget | null {
  const [t, setT] = useState<DropTarget | null>(null);
  useLayoutEffect(() => {
    if (!drag || !cards) return setT(null);
    const found = dropAt(root.current, drag, narrow);
    setT(found && cards >= 4 && found.zone !== "center" ? { ...found, zone: "center" } : found);
  }, [drag, cards, root, narrow]);
  return t;
}

/** The part of the card a drop would fill: half of it at an edge, all of it in the middle. */
/** A card that's new grows in from the edge it came from (the side it was
 *  split or dropped toward, the one it shares with the canvas), a card that
 *  closes shrinks away toward its own, and the cards beside them move over
 *  to their new places on transforms (FLIP). Only when the set of cards
 *  changes: dragging a divider or resizing the window moves nothing extra.
 *  Sizes take their new values at once, so a terminal reflows only once.
 *  Under Reduce motion cards fade in and out in place. */
function useCardMotion(root: React.RefObject<HTMLDivElement | null>, scope: string | undefined, lone: boolean, dragging: boolean) {
  const was = useRef<{ scope: string | undefined; set: string; lone: boolean; cards: Map<string, { rect: DOMRect; el: HTMLElement }> }>({ scope, set: "", lone, cards: new Map() });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const els = [...el.querySelectorAll<HTMLElement>(":scope > [data-card]:not([data-ghost])")];
    const set = els.map((c) => c.dataset.card).sort().join(" ");
    const before = was.current;
    // Reads first: every card's place, and the canvas's.
    const cards = new Map(els.map((c) => [c.dataset.card!, { rect: c.getBoundingClientRect(), el: c }]));
    was.current = { scope, set, lone, cards };
    // One card alone before and after (a narrow window shows one at a time):
    // nothing beside it to move.
    if (before.set === set || before.scope !== scope || !before.cards.size || (lone && before.lone) || dragging) return;
    const c = el.getBoundingClientRect();
    const still = reducedMotion();
    const edge = (r: DOMRect) => {
      const near = (a: number, b: number) => Math.abs(a - b) < 8;
      return near(r.right, c.right) && !near(r.left, c.left) ? (["100%", "50%", 24, 0] as const)
        : near(r.left, c.left) && !near(r.right, c.right) ? (["0%", "50%", -24, 0] as const)
        : near(r.bottom, c.bottom) && !near(r.top, c.top) ? (["50%", "100%", 0, 24] as const)
        : (["50%", "0%", 0, -24] as const);
    };
    for (const [id, { rect: r, el: card }] of cards) {
      const old = before.cards.get(id);
      if (old) {
        const dx = old.rect.left - r.left;
        const dy = old.rect.top - r.top;
        if (!still && (Math.abs(dx) >= 1 || Math.abs(dy) >= 1))
          card.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: dur("ui"), easing: ease("snappy"), composite: "add" });
        continue;
      }
      // Out of the edge it shares with the canvas alone.
      const [ox, oy, tx, ty] = edge(r);
      card.style.transformOrigin = `${ox} ${oy}`;
      const grow = card.animate(
        [{ opacity: 0, transform: still ? "none" : `translate(${tx}px, ${ty}px) scale(0.96)` }, { opacity: 1, transform: "none" }],
        { duration: dur("view"), easing: ease("smooth") },
      );
      const clear = () => (card.style.transformOrigin = "");
      grow.finished.then(clear, clear);
    }
    // Closed: a copy where it stood shrinks away toward its outer edge.
    for (const [id, { rect: r, el: gone }] of before.cards) {
      if (cards.has(id) || gone.isConnected) continue;
      const copy = gone.cloneNode(true) as HTMLElement;
      copy.dataset.ghost = "";
      // A copy is no card: drops and the next look at the set pass it by.
      delete copy.dataset.card;
      copy.setAttribute("inert", "");
      copy.setAttribute("aria-hidden", "true");
      const [ox, oy, tx, ty] = edge(r);
      Object.assign(copy.style, { left: `${r.left - c.left}px`, top: `${r.top - c.top}px`, width: `${r.width}px`, height: `${r.height}px`, transformOrigin: `${ox} ${oy}`, zIndex: "1" });
      el.appendChild(copy);
      const shrink = copy.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: still ? "none" : `translate(${tx}px, ${ty}px) scale(0.96)` }], {
        duration: dur("exit"),
        easing: ease("smooth"),
        fill: "forwards",
      });
      const drop = () => copy.remove();
      shrink.finished.then(drop, drop);
    }
  });
}

/** Where a dragged view would land. It moves between places on transforms
 *  (FLIP): the box takes its new place at once, and a transform from where
 *  it stood on screen plays back to none, so a quick sweep across the zones
 *  follows the pointer without laying the page out every frame. */
function DropBox({ box }: { box: { left: number; top: number; width: number; height: number } }) {
  const el = useRef<HTMLDivElement>(null);
  const key = `${box.left} ${box.top} ${box.width} ${box.height}`;
  const last = useRef(key);
  const from = useRef<DOMRect | null>(null);
  // Where it stands on screen before it moves, any move under way included.
  if (last.current !== key) {
    last.current = key;
    from.current = el.current?.getBoundingClientRect() ?? null;
  }
  useLayoutEffect(() => {
    const node = el.current;
    const f = from.current;
    from.current = null;
    if (!node || !f || reducedMotion()) return;
    for (const a of node.getAnimations()) a.cancel();
    const to = node.getBoundingClientRect();
    if (!to.width || !to.height) return;
    const t = `translate(${f.left - to.left}px, ${f.top - to.top}px) scale(${f.width / to.width}, ${f.height / to.height})`;
    node.animate([{ transform: t }, { transform: "none" }], { duration: T.micro, easing: ease("smooth") });
  }, [key]);
  return <div ref={el} className="card-drop" style={box} aria-hidden />;
}

function dropBox(t: DropTarget, zone: Edge | "center"): { left: number; top: number; width: number; height: number } {
  const x = t.rect.left - t.canvas.left;
  const y = t.rect.top - t.canvas.top;
  const w = t.rect.width;
  const h = t.rect.height;
  if (zone === "left") return { left: x, top: y, width: w / 2, height: h };
  if (zone === "right") return { left: x + w / 2, top: y, width: w / 2, height: h };
  if (zone === "top") return { left: x, top: y, width: w, height: h / 2 };
  if (zone === "bottom") return { left: x, top: y + h / 2, width: w, height: h / 2 };
  return { left: x, top: y, width: w, height: h };
}

// ---- an empty card ----

const PICKS: { view: CardView; key: string; hint: string }[] = [
  { view: "read", key: "r", hint: "the thread as a conversation" },
  { view: "terminal", key: "t", hint: "its terminal" },
  { view: "browser", key: "b", hint: "its dev server, in the browser" },
  { view: "files", key: "f", hint: "the checkout's files" },
];

/** What a new card offers: Read, Terminal, Browser or Files, each a click or
 *  its letter. */
export function CardPicker({ onPick, available }: { onPick: (v: CardView) => void; available: (v: CardView) => boolean }) {
  const picks = PICKS.filter((p) => available(p.view));
  return (
    <div
      className="card-picker"
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const pick = picks.find((p) => p.key === e.key.toLowerCase());
        if (!pick) return;
        e.preventDefault();
        onPick(pick.view);
      }}
    >
      <p className="card-picker-lead">Show in this card</p>
      <ul>
        {picks.map((p) => (
          <li key={p.view}>
            <button onClick={() => onPick(p.view)} title={`Show ${p.hint} here (${p.key.toUpperCase()})`}>
              <span className="card-picker-name">{VIEW_LABEL[p.view]}</span>
              <span className="card-picker-hint">{p.hint}</span>
              <kbd>{p.key.toUpperCase()}</kbd>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
