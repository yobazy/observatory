// Rows that move slide from where they were to where they are, so a
// re-sort reads as motion, not a jump (FLIP). Rows carry their key in a
// data attribute (`data-flip` unless told). Each slide is a WAAPI animation
// composited onto any still under way (as useGlide.ts does for the chat), so
// a second move mid-slide carries on from where the row is instead of
// starting over. Rows that join fade in from 4px above, one after another;
// rows that go fade and shrink a touch where they stood while the rest
// close up.
//
// It does its work only when the rows' keys change (one joins, one goes, the
// order moves): a render that changes none of them reads nothing. All reads
// come before any write, and places are layout places (offsetTop up to the
// list), so a glide under way never skews them.
import { useLayoutEffect, useRef, type DependencyList, type RefObject } from "react";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";

/** Between rows joining together; past the sixth they come with the sixth. */
const STAGGER_MS = 20;
const STAGGER_MAX = 6;
/** More rows than this joining or leaving at once is the list being
 *  swapped (a filter, another tab), not rows coming and going: it cuts. */
const MASS = 8;

export type Place = { top: number; left: number; width: number; height: number };
type Seen = Place & { row: HTMLElement; folded: boolean };

/** Where `row` is laid out in `box` (in its scrolled content), glides and
 *  other transforms aside. */
export function placeIn(row: HTMLElement, box: HTMLElement): Place {
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = row;
  while (n && n !== box) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  if (n !== box) {
    // `box` isn't positioned: from the screen, which counts transforms.
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    return { top: r.top - b.top + box.scrollTop, left: r.left - b.left + box.scrollLeft, width: r.width, height: r.height };
  }
  return { top: y, left: x, width: row.offsetWidth, height: row.offsetHeight };
}

/** One list's rows as last seen, and the passes that move them. */
export class FlipList {
  private seen = new Map<string, Seen>();
  private sig = "";
  private scope: string | undefined;
  constructor(
    private attr: string,
    private opts: { enter?: boolean; exit?: boolean },
  ) {}

  private rows(box: HTMLElement): HTMLElement[] {
    return [...box.querySelectorAll<HTMLElement>(`[data-${this.attr}]`)].filter((row) => !row.closest("[data-ghost]"));
  }

  private read(rows: HTMLElement[], box: HTMLElement): Map<string, Seen> {
    const next = new Map<string, Seen>();
    for (const row of rows) {
      if (!row.offsetParent) continue;
      // In a fold on its way shut: it goes with the fold, not on its own.
      next.set(row.getAttribute(`data-${this.attr}`)!, { ...placeIn(row, box), row, folded: !!row.closest(".fold:not(.is-shown)") });
    }
    return next;
  }

  /** Where the rows are now, without moving any: after the list resized
   *  under them (a fold settling), or when it shows another list. */
  record(box: HTMLElement, scope?: string): void {
    const rows = this.rows(box);
    this.sig = rows.map((r) => r.getAttribute(`data-${this.attr}`)).join(" ");
    this.scope = scope;
    this.seen = this.read(rows, box);
  }

  /** After a render: when the keys changed, move what moved. Returns each
   *  gliding row's key and how far it starts from its place, or null when
   *  nothing changed. */
  pass(box: HTMLElement, scope?: string): Map<string, number> | null {
    const rows = this.rows(box);
    const sig = rows.map((r) => r.getAttribute(`data-${this.attr}`)).join(" ");
    if (scope !== this.scope) {
      // Another list in the same place: nothing glides from the last one.
      this.record(box, scope);
      return new Map();
    }
    if (sig === this.sig) return null;
    this.sig = sig;
    const was = this.seen;
    // Reads first, all of them, then the writes.
    const next = this.read(rows, box);
    this.seen = next;
    const folding = !!box.querySelector(".fold:not(.is-settled)");
    const still = reducedMotion();
    const glides = new Map<string, number>();
    const joined: HTMLElement[] = [];
    for (const [k, now] of next) {
      const from = was.get(k);
      if (!from) {
        if (!now.row.closest(".fold:not(.is-settled)")) joined.push(now.row);
      } else if (!folding && Math.abs(from.top - now.top) >= 1) glides.set(k, from.top - now.top);
    }
    if (this.opts.enter && was.size && joined.length <= MASS)
      joined.forEach((row, i) =>
        row.animate(
          { opacity: [0, 1], transform: [still ? "none" : "translateY(-4px)", "none"] },
          { duration: dur("ui"), delay: Math.min(i, STAGGER_MAX) * STAGGER_MS, easing: ease("snappy"), fill: "backwards" },
        ),
      );
    if (!still)
      for (const [k, dy] of glides)
        next.get(k)!.row.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], {
          duration: dur("ui"),
          easing: ease("snappy"),
          composite: "add",
        });
    const left = this.opts.exit ? [...was].filter(([k, gone]) => !next.has(k) && !gone.row.isConnected && !gone.folded) : [];
    if (left.length <= MASS) for (const [, gone] of left) leave(box, gone, still);
    return still ? new Map() : glides;
  }
}

type Box = RefObject<HTMLElement | null> | (() => HTMLElement | null);

/** Watches `box`'s keyed rows after each render (or only when `deps`
 *  change). `enter` fades in rows that joined, after the first look;
 *  `exit` plays the going of rows that left. Another `scope` is another
 *  list in the same place, which cuts. */
export function useFlip(
  box: Box,
  { attr = "flip", enter = false, exit = false, scope, deps }: { attr?: string; enter?: boolean; exit?: boolean; scope?: string; deps?: DependencyList } = {},
) {
  const list = useRef<FlipList | null>(null);
  list.current ??= new FlipList(attr, { enter, exit });
  useLayoutEffect(() => {
    const el = typeof box === "function" ? box() : box.current;
    if (el) list.current!.pass(el, scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** A row that left: a copy where it stood fades and shrinks to 0.98 as the
 *  rows under it close up, taking no input. The list is positioned while
 *  it's there (.has-leaving), for the copy to sit in it. */
function leave(box: HTMLElement, gone: Seen, still: boolean) {
  const copy = gone.row.cloneNode(true) as HTMLElement;
  for (const n of [copy, ...copy.querySelectorAll("*")]) {
    n.removeAttribute("id");
    n.removeAttribute("role");
  }
  copy.dataset.ghost = "";
  copy.setAttribute("inert", "");
  copy.setAttribute("aria-hidden", "true");
  box.classList.add("has-leaving");
  Object.assign(copy.style, {
    position: "absolute",
    margin: "0",
    zIndex: "1",
    top: `${gone.top}px`,
    left: `${gone.left}px`,
    width: `${gone.width}px`,
    height: `${gone.height}px`,
  });
  box.appendChild(copy);
  const anim = copy.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: still ? "none" : "scale(0.98)" }], {
    duration: dur("exit"),
    easing: ease("smooth"),
    fill: "forwards",
  });
  const done = () => {
    copy.remove();
    if (!box.querySelector(":scope > [data-ghost]")) box.classList.remove("has-leaving");
  };
  anim.finished.then(done, done);
}
