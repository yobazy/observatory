// Start from the object as it actually appeared (including a drag, list
// scroll, or keyboard placement). Navigation never waits for an animation.
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import { currentLook } from "./fluidDesign";
import { lowerBoard } from "./fluidPull";

let source: { scope: string; object: string; thread: string } | undefined;
let flight: Animation | undefined;
const reader = () => document.querySelector<HTMLElement>(".fluid-stage[data-studio]:not([data-ghost] *)");

// What you clicked, over the page as Home leaves: its picture opens out into
// the workspace and its name goes to the thread's. Copies, so they take no
// clicks, and going anywhere else takes them away.
let copies: HTMLElement[] = [];
function dropCopies() {
  copies.forEach((c) => c.remove());
  copies = [];
}
function lift(el: Element | null) {
  const at = el?.getBoundingClientRect();
  if (!el || !at?.width) return;
  const copy = document.createElement("div");
  copy.className = "fluid-carried";
  copy.setAttribute("aria-hidden", "true");
  const { font, color, letterSpacing } = getComputedStyle(el);
  Object.assign(copy.style, { left: at.left + "px", top: at.top + "px", width: at.width + "px", height: at.height + "px", font, color, letterSpacing });
  copy.append(el.cloneNode(true));
  document.body.append(copy);
  copies.push(copy);
  return copy;
}
function carry(copy: HTMLElement | undefined, to: DOMRect | undefined, name: boolean) {
  if (!copy) return;
  if (!to?.width) return copy.remove();
  const from = copy.getBoundingClientRect();
  // The name lands on the name, left edges together; the picture on the middle.
  const x = name ? to.left - from.left : to.left + to.width / 2 - from.left - from.width / 2;
  const y = to.top + to.height / 2 - from.top - from.height / 2;
  const end = { opacity: 0, transform: `translate(${x}px,${y}px) scale(${name ? 1 : Math.min(3.2, to.height / from.height)})` };
  const run = copy.animate([{ opacity: 1, transform: "none" }, { opacity: name ? 1 : 0, offset: name ? .8 : .6 }, end], { duration: dur("view"), easing: ease("smooth"), fill: "forwards" });
  // Cut short, it would stay where it was lifted from.
  run.onfinish = run.oncancel = () => copy.remove();
}

function fly(node: HTMLElement, from: DOMRect, opening: boolean) {
  const to = node.getBoundingClientRect();
  if (!from.width || !from.height || !to.width || !to.height || reducedMotion()) return;
  const x = (from.left + from.width / 2) - (to.left + to.width / 2);
  const y = (from.top + from.height / 2) - (to.top + to.height / 2);
  const scale = opening ? Math.max(.2, Math.min(.7, from.width / to.width)) : 1.55;
  flight = node.animate([
    { opacity: .2, transform: `translate(${x}px,${y}px) scale(${scale})` },
    { opacity: 1, transform: "translate(0,0) scale(1)" },
  ], { duration: dur("view"), easing: ease("smooth") });
}

let sequence = 0;
function destination(get: () => HTMLElement | null | undefined, from: DOMRect, opening: boolean, landed?: (node: HTMLElement) => void) {
  const token = ++sequence;
  let frames = 0;
  function draw() {
    if (token !== sequence) return;
    const node = get();
    if (node?.clientWidth) {
      // Where it comes to rest, before it starts from the object.
      landed?.(node);
      fly(node, from, opening);
    } else if (++frames < 6) requestAnimationFrame(draw);
    // No conversation to open into (its terminal, a split).
    else dropCopies();
  }
  requestAnimationFrame(draw);
}
export function openFrom(button: HTMLElement, scope: string, thread: string, open: () => void) {
  flight?.cancel();
  dropCopies();
  sequence++;
  const object = button.dataset.object;
  source = object ? { scope, object, thread } : undefined;
  if (currentLook().motion === "flow" && !reducedMotion()) {
    const art = button.querySelector(".fluid-art");
    const picture = lift(art), name = lift(button.querySelector("strong"));
    destination(reader, (art ?? button).getBoundingClientRect(), true, (node) => {
      carry(picture, node.getBoundingClientRect(), false);
      carry(name, (node.querySelector(".flow-title strong") ?? document.querySelector(".ws-bar.is-fluid .ws-bar-thread.is-on > span:last-child"))?.getBoundingClientRect(), true);
    });
  }
  open();
  // The thread already open, too.
  lowerBoard();
}

export function returnHome(thread: string, back: () => void) {
  const origin = source;
  const from = reader()?.getBoundingClientRect();
  source = undefined;
  sequence++;
  flight?.cancel();
  dropCopies();
  if (from && origin?.thread === thread && currentLook().motion === "flow" && !reducedMotion()) {
    destination(() => {
      const selector = `[data-scope="${CSS.escape(origin.scope)}"] [data-object="${CSS.escape(origin.object)}"]`;
      return document.querySelector<HTMLElement>(selector + " .fluid-art");
    }, from, false);
  }
  back();
}
