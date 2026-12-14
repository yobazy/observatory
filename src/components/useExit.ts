// Exits for things the app mounts and unmounts outright (dialogs, menus,
// popovers, the page over the threads): as one unmounts, a copy of it stays
// on screen where it was and plays its exit, then goes. The copy takes no
// input, has no ids or roles and is hidden from screen readers, so nothing
// waits on it and nothing finds it (modalOpen() in reducedMotion.ts skips
// it too). If the same thing opens again before its copy has gone, it starts
// from where the copy had got to and goes back, instead of snapping.
//
// Parents keep writing `{open && <Dialog/>}`: the component holding the
// element calls useExit. For something whose parent keeps it mounted with
// an `open` flag, usePresence.ts does the same with CSS transitions.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { T } from "../nebula/motion";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";

/** One part of the exit: `sel` picks it inside the element (unset is the
 *  element itself), `to` is where it goes. Reduce motion keeps only the
 *  opacity. */
export type ExitPart = { sel?: string; to: { opacity?: number; transform?: string } };

export type ExitSpec = {
  parts: ExitPart[];
  /** Which --t-* token it leaves on; exit unless set. */
  ms?: keyof typeof T;
  /** Which token coming back mid-exit takes; ui unless set. */
  enterMs?: keyof typeof T;
  /** The parts by where the copy lands, when that decides the way out. */
  partsAt?: (parent: Node) => ExitPart[];
  /** No copy this time (checked as it unmounts): what replaces it covers it. */
  skip?: () => boolean;
  /** Where in its parent the copy goes; where the element was unless set. */
  before?: (parent: Node) => Node | null;
  /** Something to do on the copy first (a picked item's blink), and how
   *  long to wait for it before the exit. */
  prelude?: (copy: HTMLElement) => number;
  /** Whether `el` is the same thing coming back as `copy` was: by default
   *  it stands where the copy stood (same inline left and top), so a menu
   *  opened at another click doesn't count. */
  same?: (el: HTMLElement, copy: HTMLElement) => boolean;
};

const copies = new Map<string, HTMLElement>();

/** Plays `spec` on a copy of `ref`'s element when it unmounts. `key` names
 *  it: one copy per key, and what a reopen comes back from. */
export function useExit(ref: RefObject<HTMLElement | null>, key: string, spec: ExitSpec) {
  // The element as last rendered: it may come after the first render (a
  // card that waits for its data), and it's what leaves when this unmounts.
  const attached = useRef<HTMLElement | null>(null);
  const latest = useRef({ key, spec });
  latest.current = { key, spec };
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === attached.current) return;
    attached.current = el;
    if (!el) return;
    // After this commit's other effects: its place is set by then, and a
    // copy of one that closed in the same commit has been made.
    queueMicrotask(() => {
      const { key, spec } = latest.current;
      const copy = copies.get(key);
      if (!copy || !el.isConnected) return;
      copies.delete(key);
      if ((spec.same ?? samePlace)(el, copy)) comeBack(el, copy, spec);
      else copies.set(key, copy);
    });
  });
  useLayoutEffect(
    () => () => {
      const el = attached.current;
      const { key, spec } = latest.current;
      const parent = el?.parentNode;
      if (!el || !parent || spec.skip?.()) return;
      const next = el.nextSibling;
      const copy = el.cloneNode(true) as HTMLElement;
      // Where it stands now, mid-entrance perhaps: the exit goes on from there.
      const from = spec.parts.map((part) => {
        const node = part.sel ? el.querySelector<HTMLElement>(part.sel) : el;
        return node ? styleOf(node, Object.keys(part.to)) : null;
      });
      keepState(el, copy);
      // React's rehearsal unmount (StrictMode) leaves the element where it
      // was: only a real one is gone by the time this runs, before paint.
      queueMicrotask(() => {
        if (!el.isConnected && parent.isConnected) leave(copy, from, key, parent, next, spec);
      });
    },
    [],
  );
}

const samePlace = (el: HTMLElement, copy: HTMLElement) => el.style.left === copy.style.left && el.style.top === copy.style.top;

type Style = Record<string, string>;
const styleOf = (node: Element, keys: string[]): Style => {
  const cs = getComputedStyle(node);
  return Object.fromEntries(keys.map((k) => [k, cs.getPropertyValue(k)]));
};

/** What cloneNode leaves behind: where each scrolled part was scrolled to,
 *  and what each canvas had drawn. Kept on the copy until it's placed. */
const scrolls = new WeakMap<HTMLElement, [number, number, number][]>();
function keepState(el: HTMLElement, copy: HTMLElement) {
  const all = el.querySelectorAll("*");
  const into = copy.querySelectorAll("*");
  const scrolled: [number, number, number][] = [];
  if (el.scrollTop || el.scrollLeft) scrolled.push([-1, el.scrollTop, el.scrollLeft]);
  for (let i = 0; i < all.length; i++) {
    const n = all[i];
    if (n.scrollTop || n.scrollLeft) scrolled.push([i, n.scrollTop, n.scrollLeft]);
    if (n instanceof HTMLCanvasElement && n.width && n.height) {
      try {
        (into[i] as HTMLCanvasElement).getContext("2d")?.drawImage(n, 0, 0);
      } catch {
        // A canvas in another context (WebGL) may not give its pixels.
      }
    }
  }
  if (scrolled.length) scrolls.set(copy, scrolled);
}

function leave(copy: HTMLElement, from: (Style | null)[], key: string, parent: Node, next: Node | null, spec: ExitSpec) {
  for (const n of [copy, ...copy.querySelectorAll("*")]) {
    n.removeAttribute("id");
    n.removeAttribute("role");
    n.removeAttribute("aria-modal");
  }
  // A copied frame or player would load its page or media again.
  for (const n of copy.querySelectorAll("iframe, video, audio, source, object, embed")) {
    n.removeAttribute("src");
    n.removeAttribute("srcdoc");
    n.removeAttribute("data");
  }
  copy.setAttribute("inert", "");
  copy.setAttribute("aria-hidden", "true");
  copy.dataset.state = "closing";
  // styles.css stops the copy's own CSS animations, its entrance among them.
  copy.dataset.ghost = "";
  const at = spec.before ? spec.before(parent) : next && next.parentNode === parent ? next : null;
  parent.insertBefore(copy, at);
  const scrolled = scrolls.get(copy);
  if (scrolled) {
    const into = copy.querySelectorAll("*");
    for (const [i, top, left] of scrolled) {
      const n = i < 0 ? copy : into[i];
      n.scrollTop = top;
      n.scrollLeft = left;
    }
  }
  copies.get(key)?.remove();
  copies.set(key, copy);
  const wait = spec.prelude?.(copy) ?? 0;
  const parts = spec.partsAt?.(parent) ?? spec.parts;
  const ms = dur(spec.ms ?? "exit");
  const still = reducedMotion();
  for (const [i, part] of parts.entries()) {
    const node = part.sel ? copy.querySelector<HTMLElement>(part.sel) : copy;
    if (!node) continue;
    const to: Style = still ? { opacity: String(part.to.opacity ?? 1) } : ({ ...part.to } as Style);
    const start = from[i] ?? styleOf(node, Object.keys(to));
    node.animate([pick(start, Object.keys(to)), to], { duration: ms, delay: wait, easing: ease("smooth"), fill: "both" });
  }
  setTimeout(() => {
    copy.remove();
    if (copies.get(key) === copy) copies.delete(key);
  }, wait + ms + 20);
}

/** `el` opening while its copy is still leaving: take the copy away and
 *  run `el` from where the copy was back to itself. */
function comeBack(el: HTMLElement, copy: HTMLElement, spec: ExitSpec) {
  const pairs = spec.parts.map((part) => {
    const node = part.sel ? el.querySelector<HTMLElement>(part.sel) : el;
    const was = part.sel ? copy.querySelector<HTMLElement>(part.sel) : copy;
    return { node, was, keys: Object.keys(part.to) };
  });
  // Where the copy has got to, before it goes.
  const from = pairs.map(({ was, keys }) => (was ? styleOf(was, keys) : null));
  copy.remove();
  for (const [i, { node, keys }] of pairs.entries()) {
    if (!node || !from[i]) continue;
    // Its own entrance would start over from nothing.
    for (const anim of node.getAnimations()) anim.cancel();
    const to = styleOf(node, keys);
    node.animate([from[i], to], { duration: dur(spec.enterMs ?? "ui"), easing: ease("smooth") });
  }
}

const pick = (s: Style, keys: string[]): Style => Object.fromEntries(keys.map((k) => [k, s[k]]));

/** A popover's exit: it fades where it stands. */
export const POP_EXIT: ExitSpec = { parts: [{ to: { opacity: 0 } }] };
