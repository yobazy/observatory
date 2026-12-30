// Start from the object as it actually appeared (including a drag, list
// scroll, or keyboard placement). Navigation never waits for an animation.
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import { getState, subscribe } from "../nebula/store";
import { currentLook } from "./fluidDesign";
import { lowerBoard } from "./boardUp";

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

// Back to Home, by any way there: the conversation stays up as Home comes in
// under it, and shrinks onto its picture on the board. It's the pane itself,
// which stays mounted under a page (styles.css), not a copy: a long thread
// would be slow to copy.
let leaving: { pane?: HTMLElement; name?: HTMLElement; run?: Animation } | undefined;
function stay() {
  const was = leaving;
  leaving = undefined;
  if (!was) return;
  delete was.pane?.dataset.leaving;
  was.name?.remove();
  was.run?.cancel();
}

/** The open thread's picture on Home's board, if it's in view: what you
 *  opened it from, or its own place if you came another way. */
function landing(thread: string, from: typeof source) {
  const home = document.querySelector(".home.is-fluid:not([data-ghost] *)");
  const own = `[data-object="thread-${CSS.escape(thread)}"]`;
  const opened = from?.thread === thread && `[data-scope="${CSS.escape(from.scope)}"] [data-object="${CSS.escape(from.object)}"]`;
  const object = (opened && home?.querySelector(opened)) || home?.querySelector(own);
  const art = object?.querySelector<HTMLElement>(".fluid-art");
  const field = object?.closest(".fluid-field")?.getBoundingClientRect();
  const at = art?.getBoundingClientRect();
  if (!at?.width || !field || at.bottom <= field.top || at.top >= field.bottom) return;
  return { art: art!, name: object!.querySelector("strong") };
}

function leave(thread: string) {
  const origin = source;
  source = undefined;
  sequence++;
  flight?.cancel();
  dropCopies();
  stay();
  const stage = reader();
  if (!stage || currentLook().motion !== "flow") return;
  const from = stage.getBoundingClientRect();
  const still = reducedMotion();
  const pane = stage.closest<HTMLElement>(".column-terminal") ?? undefined;
  const name = still ? undefined : lift(document.querySelector(".ws-bar.is-fluid .ws-bar-thread.is-on > span:last-child"));
  const mine: NonNullable<typeof leaving> = { pane, name };
  leaving = mine;
  if (pane) pane.dataset.leaving = "";
  // Home is on the page by the next frame.
  requestAnimationFrame(() => {
    if (leaving !== mine) return;
    const to = still ? undefined : landing(thread, origin);
    const at = to?.art.getBoundingClientRect();
    if (to) fly(to.art, from, false);
    carry(name, to?.name?.getBoundingClientRect(), true);
    // One name at a time: the board's own shows as the carried one lands.
    if (name) to?.name?.animate([{ opacity: 0 }, { opacity: 0, offset: .8 }, { opacity: 1 }], { duration: dur("view"), easing: ease("smooth") });
    if (!pane) return;
    const box = pane.getBoundingClientRect();
    const end = at && box.width
      ? `translate(${at.left + at.width / 2 - box.left - box.width / 2}px,${at.top + at.height / 2 - box.top - box.height / 2}px) scale(${Math.max(.2, at.width / box.width)})`
      : "none";
    const run = pane.animate([
      { opacity: 1, transform: "none" },
      { opacity: 0, offset: at ? .6 : 1 },
      { opacity: 0, transform: end },
    ], { duration: dur("view"), easing: ease("smooth"), fill: "forwards" });
    mine.run = run;
    run.onfinish = run.oncancel = () => {
      if (leaving === mine) stay();
    };
  });
}

let view = getState().view;
subscribe(() => {
  const s = getState();
  if (s.view === view) return;
  const was = view;
  view = s.view;
  if (was === "sessions" && view === "home") leave(s.selectedSession && "Agent" in s.selectedSession ? s.selectedSession.Agent : "");
  // Going on, or straight back: the pane is where it was.
  else stay();
});
