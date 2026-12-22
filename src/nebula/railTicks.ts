// Which of a long thread's turns get a tick on the Read view's rail: as many
// as fit its height, spread from the first turn to the last, the one you're
// reading always among them. Kept free of the app so its tests run under
// plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/viewport/rail/native-chat-message-rail-items.ts

/** The most ticks the rail draws, however tall it is. */
export const RAIL_MAX = 30;
/** A tick's height on the rail: 2px drawn, 4.5px above and below (styles.css). */
const TICK_PX = 11;
/** The share of the Read view's height the rail may take (`.rd-rail`), in tenths. */
const RAIL_TENTHS = 7;

/** How many ticks fit a Read view `height` px tall: never fewer than three,
 *  so a short one still says first, here and last. */
export const railFits = (height: number): number => Math.min(RAIL_MAX, Math.max(3, Math.floor((height * RAIL_TENTHS) / (TICK_PX * 10))));

/** The turns that get a tick, by their place among `count`, in order: all
 *  of them while they fit, else `max` spread evenly from the first to the
 *  last, with `keep` (the one you're reading) in place of the one nearest
 *  it, so the rail always shows where you are. */
export function railTicks(count: number, keep: number | null, max = RAIL_MAX): number[] {
  if (count <= max || max < 2) return Array.from({ length: Math.max(0, count) }, (_, i) => i);
  const ticks = Array.from({ length: max }, (_, i) => Math.round((i * (count - 1)) / (max - 1)));
  if (keep === null || keep < 0 || keep >= count || ticks.includes(keep)) return ticks;
  // Never the ends: they say where the thread starts and stops.
  let nearest = 1;
  for (let i = 2; i < max - 1; i++) if (Math.abs(ticks[i] - keep) < Math.abs(ticks[nearest] - keep)) nearest = i;
  ticks[nearest] = keep;
  return ticks;
}
