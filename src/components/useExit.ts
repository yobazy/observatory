// Exits for things the app mounts and unmounts outright (dialogs, menus,
// popovers, views): as one unmounts, a copy of it stays on screen where it
// was and plays its exit, then goes. The copy takes no input and has no
// ids, so nothing waits on it and nothing finds it. If the same thing opens
// again before its copy has gone, it starts from where the copy had got to
// and goes back, instead of snapping to its start.
//
// Parents keep writing `{open && <Dialog/>}`: the component holding the
// element calls useExit. For something whose parent keeps it mounted with
// an `open` flag, usePresence.ts does the same with CSS transitions.
import { useLayoutEffect, type RefObject } from "react";
import { T } from "../nebula/motion";
import { ease, reducedMotion } from "../nebula/reducedMotion";

/** One part of the exit: `sel` picks it inside the element (unset is the
 *  element itself), `to` is where it goes. Reduce motion keeps only the
 *  opacity. */
export type ExitPart = { sel?: string; to: { opacity?: number; transform?: string } };

export type ExitSpec = {
  parts: ExitPart[];
  /** How long it takes; T.exit unless set. */
  ms?: number;
  /** The parts by where the copy lands, when that decides the way out
   *  (a view going back to the threads, or giving way to another). */
  partsAt?: (parent: Node) => ExitPart[];
  /** Something to do on the copy first (a picked item's blink), and how
   *  long to wait for it before the exit. */
  before?: (copy: HTMLElement) => number;
  /** How far the copy and a reopened one may stand apart and still count
   *  as the same thing coming back (a menu at another click doesn't). */
  near?: number;
};

const copies = new Map<string, HTMLElement>();

/** Plays `spec` on a copy of `ref`'s element when it unmounts. `key` names
 *  it: one copy per key, and what a reopen comes back from. */
export function useExit(ref: RefObject<HTMLElement | null>, key: string, spec: ExitSpec) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const copy = copies.get(key);
    if (copy) {
      copies.delete(key);
      comeBack(el, copy, spec);
    }
    return () => {
      const parent = el.parentNode;
      if (!parent) return;
      const next = el.nextSibling;
      const copy = el.cloneNode(true) as HTMLElement;
      // Where it stands now, mid-entrance perhaps: the exit goes on from there.
      const from = spec.parts.map((part) => {
        const node = part.sel ? el.querySelector<HTMLElement>(part.sel) : el;
        return node ? styleOf(node, Object.keys(part.to)) : null;
      });
      // React's rehearsal unmount (StrictMode) leaves the element where it
      // was: only a real one is gone by the time this runs, before paint.
      queueMicrotask(() => {
        if (!el.isConnected && parent.isConnected) leave(copy, from, key, parent, next, spec);
      });
    };
  }, [ref, key]);
}

type Style = Record<string, string>;
const styleOf = (node: Element, keys: string[]): Style => {
  const cs = getComputedStyle(node);
  return Object.fromEntries(keys.map((k) => [k, cs.getPropertyValue(k)]));
};

function leave(copy: HTMLElement, from: (Style | null)[], key: string, parent: Node, next: Node | null, spec: ExitSpec) {
  copy.removeAttribute("id");
  for (const n of copy.querySelectorAll("[id]")) n.removeAttribute("id");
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
  parent.insertBefore(copy, next && next.parentNode === parent ? next : null);
  copies.get(key)?.remove();
  copies.set(key, copy);
  const wait = spec.before?.(copy) ?? 0;
  const parts = spec.partsAt?.(parent) ?? spec.parts;
  const ms = spec.ms ?? T.exit;
  const still = reducedMotion();
  for (const [i, part] of parts.entries()) {
    const node = part.sel ? copy.querySelector<HTMLElement>(part.sel) : copy;
    if (!node) continue;
    const to: Style = still ? { opacity: String(part.to.opacity ?? 1) } : { ...part.to } as Style;
    const at = from[i] ?? styleOf(node, Object.keys(to));
    node.animate([pick(at, Object.keys(to)), to], { duration: ms, delay: wait, easing: ease("smooth"), fill: "both" });
  }
  setTimeout(() => {
    copy.remove();
    if (copies.get(key) === copy) copies.delete(key);
  }, wait + ms + 20);
}

/** `el` opening while its copy is still leaving: take the copy away and
 *  run `el` from where the copy was back to itself. */
function comeBack(el: HTMLElement, copy: HTMLElement, spec: ExitSpec) {
  const a = el.getBoundingClientRect();
  const b = copy.getBoundingClientRect();
  const near = spec.near ?? 4;
  if (Math.abs(a.left - b.left) > near || Math.abs(a.top - b.top) > near) return;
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
    node.animate([from[i], to], { duration: T.ui, easing: ease("smooth") });
  }
}

const pick = (s: Style, keys: string[]): Style => Object.fromEntries(keys.map((k) => [k, s[k]]));

/** A popover's exit: it fades where it stands. */
export const POP_EXIT: ExitSpec = { parts: [{ to: { opacity: 0 } }] };
