// The sky over Home (HomeSky.tsx): each thread is a star, and a project's
// threads are a constellation. Where a star sits comes from its id, so the
// sky looks the same each time you come back and you can learn your way
// around it. Pure, so it can be tested.

export type Light = "waiting" | "running" | "unread" | "quiet";

export interface SkyThread {
  id: string;
  light: Light;
  /** When its status last changed (ms). */
  at: number;
}

export interface SkyProject {
  id: string;
  threads: readonly SkyThread[];
}

export interface Star extends SkyThread {
  /** Percent of the open sky's width and height, to the star's middle. */
  x: number;
  y: number;
}

export interface Constellation {
  id: string;
  stars: Star[];
}

const COLS = 6;
const ROWS = 2;
export const MOST_PROJECTS = COLS * ROWS;
export const MOST_STARS = 7;
/** What the stars keep to, in the open sky over the hill (.sky-open). */
export const SKY_BOX = { left: 3, right: 97, top: 12, bottom: 97 };

const LIGHTS: Record<Light, number> = { waiting: 0, running: 1, unread: 2, quiet: 3 };
const brightest = (a: SkyThread, b: SkyThread) => LIGHTS[a.light] - LIGHTS[b.light] || b.at - a.at || (a.id < b.id ? -1 : 1);
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** 0 to 1, the same for the same words (FNV-1a, stirred). */
export function chance(words: string): number {
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The liveliest projects, each in a patch of sky of its own, with their
 *  brightest threads as stars, left to right so a line can join them. */
export function skyOf(projects: readonly SkyProject[]): Constellation[] {
  const shown = projects
    .filter((p) => p.threads.length)
    .map((p) => ({ id: p.id, threads: [...p.threads].sort(brightest).slice(0, MOST_STARS) }))
    .sort((a, b) => brightest(a.threads[0], b.threads[0]))
    .slice(0, MOST_PROJECTS)
    // Patches go out in id order, so one project coming or going moves few others.
    .sort(byId);
  const taken = new Set<number>();
  return shown.map((p) => {
    let patch = Math.floor(chance(p.id) * MOST_PROJECTS);
    // A step that shares no factor with 12 visits every patch.
    while (taken.has(patch)) patch = (patch + 5) % MOST_PROJECTS;
    taken.add(patch);
    return { id: p.id, stars: starsIn(patch, p.threads) };
  });
}

function starsIn(patch: number, threads: readonly SkyThread[]): Star[] {
  const w = (SKY_BOX.right - SKY_BOX.left) / COLS;
  const h = (SKY_BOX.bottom - SKY_BOX.top) / ROWS;
  const left = SKY_BOX.left + (patch % COLS) * w;
  const top = SKY_BOX.top + Math.floor(patch / COLS) * h;
  const placed: Star[] = [];
  for (const t of [...threads].sort(byId)) {
    let best = { x: 0, y: 0, room: -1 };
    // The first spot with room around it, else the roomiest tried.
    for (let i = 0; i < 16 && best.room < 0.28; i++) {
      const x = chance(`${t.id}x${i}`);
      const y = chance(`${t.id}y${i}`);
      const room = Math.min(1, ...placed.map((s) => Math.hypot((s.x - left) / w - 0.08 - x * 0.84, ((s.y - top) / h - 0.08 - y * 0.84) * 0.6)));
      if (room > best.room) best = { x, y, room };
    }
    placed.push({ ...t, x: left + w * (0.08 + best.x * 0.84), y: top + h * (0.08 + best.y * 0.84) });
  }
  return placed.sort((a, b) => a.x - b.x);
}

export type Hour = "dawn" | "day" | "dusk" | "night";

/** The sky's color at this hour, and the question over the box. */
export function hourOf(hour: number): { sky: Hour; ask: string } {
  const sky: Hour = hour < 5 || hour >= 21 ? "night" : hour < 9 ? "dawn" : hour < 17 ? "day" : "dusk";
  const when = sky === "night" ? "tonight" : hour < 12 ? "this morning" : sky === "day" ? "this afternoon" : "this evening";
  return { sky, ask: `What needs doing ${when}?` };
}
