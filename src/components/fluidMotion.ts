// Start from the object as it actually appeared (including a drag, list
// scroll, or keyboard placement). Navigation never waits for an animation.
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import { currentLook } from "./fluidDesign";

let source: { scope: string; object: string; thread: string } | undefined;
let flight: Animation | undefined;
const reader = () => document.querySelector<HTMLElement>(".reader[data-studio]:not([data-ghost] *)");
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
function destination(get: () => HTMLElement | null | undefined, from: DOMRect, opening: boolean) {
  const token = ++sequence;
  let frames = 0;
  function draw() {
    if (token !== sequence) return;
    const node = get();
    if (node?.clientWidth) fly(node, from, opening);
    else if (++frames < 6) requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
export function openFrom(button: HTMLElement, scope: string, thread: string, open: () => void) {
  flight?.cancel();
  sequence++;
  const object = button.dataset.object;
  source = object ? { scope, object, thread } : undefined;
  if (currentLook().motion === "flow" && !reducedMotion()) destination(reader, button.getBoundingClientRect(), true);
  open();
}

export function returnHome(thread: string, back: () => void) {
  const origin = source;
  const from = reader()?.getBoundingClientRect();
  source = undefined;
  sequence++;
  flight?.cancel();
  if (from && origin?.thread === thread && currentLook().motion === "flow" && !reducedMotion()) {
    destination(() => {
      const selector = `[data-scope="${CSS.escape(origin.scope)}"] [data-object="${CSS.escape(origin.object)}"]`;
      return document.querySelector<HTMLElement>(selector + " .fluid-art");
    }, from, false);
  }
  back();
}
