// Whether you've clicked or typed since a moment: a checkpoint put back after
// an update's relaunch (checkpoint.ts) gives way to anything you've done.

let lastActAt = 0;
let watching = false;

/** Keys and clicks anywhere in the page. Once, however often it's asked for. */
export function watchInput() {
  if (watching) return;
  watching = true;
  const act = () => (lastActAt = Date.now());
  for (const type of ["keydown", "pointerdown"]) window.addEventListener(type, act, { capture: true, passive: true });
}

/** Whether you clicked or typed in the window after `t`. */
export const actedSince = (t: number): boolean => lastActAt > t;
