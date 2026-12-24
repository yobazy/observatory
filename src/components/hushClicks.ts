/** Presses this close together in time and place are one double-click. */
export const DOUBLE_MS = 500;
const NEAR_PX = 24;
const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"] as const;

/** A dialog that goes at a click leaves the page under the pointer: the rest
 *  of a double or triple click, in the same place, is for nothing there. */
export function hushClicks(at: { clientX: number; clientY: number }) {
  let until = Date.now() + DOUBLE_MS;
  let down = false;
  const stop = () => {
    clearInterval(end);
    for (const t of PRESSES) window.removeEventListener(t, onPress, true);
  };
  const onPress = (e: MouseEvent) => {
    const now = Date.now();
    if (e.type === "pointerdown" || e.type === "mousedown") {
      down = now < until && Math.hypot(e.clientX - at.clientX, e.clientY - at.clientY) <= NEAR_PX;
      if (!down) return;
      until = now + DOUBLE_MS;
    }
    // One let go late still ends the press that was swallowed.
    if (!down) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const end = setInterval(() => Date.now() >= until + DOUBLE_MS && stop(), DOUBLE_MS);
  for (const t of PRESSES) window.addEventListener(t, onPress, true);
}
