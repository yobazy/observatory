// A long diff in runs of lines, and which runs are near enough to the screen
// to draw (components/DiffLines.tsx). A run is few enough lines to draw
// within a frame or two.

/** Lines at first, and with each "Show more". */
export const DIFF_PART = 160;

/** Lines in a run. Divides DIFF_PART, so a part ends where a run does. */
const RUN = 20;

export interface Near {
  from: number;
  to: number;
}

export function runsOf<T>(lines: readonly T[]): { size: number; all: T[][] } {
  const all: T[][] = [];
  for (let i = 0; i < lines.length; i += RUN) all.push(lines.slice(i, i + RUN));
  return { size: RUN, all };
}

/** The runs to draw of `count`, each `tall` high, when the first starts `y`
 *  points under the top of a screen `screen` high: those on it, and `over`
 *  screens either side. None when it's all further off. */
export function near(y: number, screen: number, tall: number, count: number, over = 1): Near {
  return { from: Math.max(0, Math.floor((-over * screen - y) / tall)), to: Math.min(count - 1, Math.floor(((1 + over) * screen - y) / tall)) };
}

/** What to draw next, on the way from `was` to `next`: gone somewhere
 *  else on the page, the run in the middle of the screen, then one more either
 *  side at a time, so a long fling never waits for lines it has gone past. */
export function step(was: Near, next: Near, onScreen: Near): Near {
  if (next.from > next.to) return next;
  const core = onScreen.from > onScreen.to ? next : onScreen;
  if (was.from > was.to || was.to < core.from || was.from > core.to) {
    const mid = Math.floor((core.from + core.to) / 2);
    return { from: mid, to: mid };
  }
  return { from: Math.max(next.from, was.from - 1), to: Math.min(next.to, was.to + 1) };
}
