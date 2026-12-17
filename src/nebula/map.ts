// The map (S38): every agent as a star. The top lead sits top centre, each
// project's lead in rows of arcs below it (a dim placeholder for a project with
// no lead), and each lead's threads in a ring around it, a thread's own
// children close beside it. Tree lines say who started whom (lineage.ts);
// talk lines are the traffic log's last ten minutes (traffic.ts). All of it
// is worked out here from plain data, so the same agents always land in the
// same places, and the drop on a drag is decided here too (mapDrop()).
// Kept free of the app so its tests run under plain Node.
import type { TrafficEntry } from "./traffic.ts";

export type StarState = "waiting" | "running" | "done" | "idle";
export type StarKind = "top" | "lead" | "thread";

export interface Star {
  /** The agent's id; a placeholder's is `project:<project id>`. */
  id: string;
  kind: StarKind;
  /** The project it's in; null for the top lead. */
  project: string | null;
  x: number;
  y: number;
  state: StarState;
  name: string;
  /** A project with no lead: a dim star named after it, no agent behind it. */
  placeholder?: true;
}

export interface Edge {
  from: string;
  to: string;
  kind: "tree" | "talk";
  /** A talk line from the last two minutes: it has a dot moving along it. */
  live: boolean;
  /** How strongly it's drawn, 1 down to 0 as a talk line ages to ten minutes. */
  strength: number;
  /** The traffic entry behind a talk line. */
  entry?: TrafficEntry;
}

/** A project's patch of sky around its lead, for the halo and its label. */
export interface Cluster {
  project: string;
  name: string;
  /** The star it's drawn around. */
  lead: string;
  r: number;
}

export interface MapLayout {
  stars: Star[];
  edges: Edge[];
  clusters: Cluster[];
  width: number;
  height: number;
}

/** What the map needs of an agent (nebula's Agent fits). */
export interface MapAgent {
  id: string;
  name: string;
  worktree_id: string;
  status: string;
  archived: boolean;
}
export interface MapWorktree {
  id: string;
  project_id: string;
}
export interface MapProject {
  id: string;
  name: string;
}
/** The leads: the top lead's agent id, and each project's lead's. */
export interface MapLeads {
  top: string | null;
  byProject: Readonly<Record<string, string>>;
}

export const placeholderId = (projectId: string) => `project:${projectId}`;

/** A star's colour, from its agent's status. A lead that finished its turn
 *  is listening, not done. */
export function starState(status: string, kind: StarKind = "thread"): StarState {
  if (status === "needs_feedback") return "waiting";
  if (status === "running") return "running";
  if (status === "finished") return kind === "thread" ? "done" : "idle";
  return "idle";
}

/** A small, steady hash of a string: the same id gives the same place. */
export function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const byHash = (a: string, b: string) => hashOf(a) - hashOf(b) || a.localeCompare(b);

/** The sizes the layout works in, map pixels. */
export const MAP = {
  /** Thread ring around a lead, for up to RING_SLOTS threads. */
  ring: 100,
  ringSlots: 7,
  /** How far a thread's child sits from it. */
  child: 62,
  /** Space around the stars, for labels and the overlays. */
  margin: 90,
  /** Room between two clusters. */
  gap: 36,
  /** A cluster with nothing around its lead. */
  bare: 70,
  /** Room between the top lead and the first row of clusters. */
  drop: 70,
  /** How wide a row of clusters gets before the next starts, unless
   *  layoutToFit() picks a width for the space there is. */
  rowWidth: 860,
  /** How far a row's middle dips below its ends. */
  sag: 36,
  /** How close a drop has to be to a lead to land on it. */
  hit: 52,
} as const;

/** Lay the map out. `projects` in the sidebar's order; `lineage` is each
 *  agent's parent (lineage.ts allLineage()). Archived agents aren't drawn,
 *  nor agents in a project that isn't listed. */
export function mapLayout(
  agents: readonly MapAgent[],
  worktrees: Readonly<Record<string, MapWorktree>>,
  projects: readonly MapProject[],
  lineage: Readonly<Record<string, { parent: string | null }>>,
  leads: MapLeads,
  opts: { rowWidth?: number; minRadius?: number } = {},
): MapLayout {
  const rowWidth = opts.rowWidth ?? MAP.rowWidth;
  const live = new Map(agents.filter((a) => !a.archived).map((a) => [a.id, a]));
  const projectOf = (a: MapAgent) => worktrees[a.worktree_id]?.project_id ?? null;
  const listed = new Set(projects.map((p) => p.id));
  const top = leads.top && live.has(leads.top) ? live.get(leads.top)! : null;
  const leadIds = new Set([...(top ? [top.id] : []), ...Object.values(leads.byProject)]);

  // Each project's lead star: its lead, or a placeholder.
  const leadStar: Record<string, Star> = {};
  for (const p of projects) {
    const id = leads.byProject[p.id];
    const a = id ? live.get(id) : undefined;
    leadStar[p.id] = a
      ? { id: a.id, kind: "lead", project: p.id, x: 0, y: 0, state: starState(a.status, "lead"), name: a.name }
      : { id: placeholderId(p.id), kind: "lead", project: p.id, x: 0, y: 0, state: "idle", name: p.name, placeholder: true };
  }

  const threads = [...live.values()].filter((a) => !leadIds.has(a.id) && listed.has(projectOf(a) ?? ""));
  const threadIds = new Set(threads.map((a) => a.id));
  const parentOf = (id: string) => lineage[id]?.parent ?? null;

  // Where each thread hangs: beside its parent thread when that's in the
  // same project, else on its lead's ring.
  const kids = new Map<string, string[]>();
  const ringOf = new Map<string, string[]>();
  for (const a of threads) {
    const p = parentOf(a.id);
    const project = projectOf(a)!;
    const beside = p && threadIds.has(p) && projectOf(live.get(p)!) === project && !loops(a.id, parentOf, threadIds);
    if (beside) (kids.get(p!) ?? kids.set(p!, []).get(p!)!).push(a.id);
    else (ringOf.get(project) ?? ringOf.set(project, []).get(project)!).push(a.id);
  }

  // Each cluster laid out around its lead at 0,0 first.
  const rel = new Map<string, { x: number; y: number }>();
  const radius: Record<string, number> = {};
  for (const p of projects) {
    const ring = (ringOf.get(p.id) ?? []).sort(byHash);
    const slots = Math.max(MAP.ringSlots, ring.length);
    const r = Math.max(MAP.ring, (slots * 84) / (2 * Math.PI));
    const turn = ((hashOf(p.id) % 360) * Math.PI) / 180;
    let far = 0;
    const place = (id: string, x: number, y: number, dir: number, depth: number) => {
      rel.set(id, { x, y });
      far = Math.max(far, Math.hypot(x, y));
      const mine = (kids.get(id) ?? []).sort(byHash);
      mine.forEach((k, j) => {
        const a = dir + (j - (mine.length - 1) / 2) * 0.55;
        place(k, x + MAP.child * Math.cos(a), y + MAP.child * Math.sin(a), a, depth + 1);
      });
    };
    ring.forEach((id, i) => {
      const a = turn + (i * 2 * Math.PI) / slots;
      place(id, r * Math.cos(a), r * Math.sin(a), a, 0);
    });
    radius[p.id] = Math.max(ring.length ? far + 40 : MAP.bare, opts.minRadius ?? 0);
  }

  // The leads in rows under the top lead, in order, each row centred and
  // dipping a little in the middle, as an arc does; each lead given room
  // for its cluster. Rows keep the map about as wide as a column.
  const rows: MapProject[][] = [[]];
  let used = 0;
  for (const p of projects) {
    const w = 2 * radius[p.id];
    if (rows[rows.length - 1].length && used + MAP.gap + w > rowWidth) {
      rows.push([]);
      used = 0;
    }
    used += (rows[rows.length - 1].length ? MAP.gap : 0) + w;
    rows[rows.length - 1].push(p);
  }
  const centre = { x: 0, y: 0 };
  const leadAt: Record<string, { x: number; y: number }> = {};
  let rowTop = MAP.drop;
  for (const row of rows) {
    const width = row.reduce((sum, p) => sum + 2 * radius[p.id], 0) + Math.max(0, row.length - 1) * MAP.gap;
    const tall = Math.max(...row.map((p) => radius[p.id]));
    let x = -width / 2;
    for (const p of row) {
      const r = radius[p.id];
      const mid = x + r;
      const off = width > 2 * r ? mid / (width / 2) : 0;
      leadAt[p.id] = { x: mid, y: rowTop + tall + MAP.sag * (1 - off * off) };
      x += 2 * r + MAP.gap;
    }
    rowTop += 2 * tall + MAP.sag + MAP.gap;
  }

  const stars: Star[] = [];
  if (top) stars.push({ id: top.id, kind: "top", project: null, x: centre.x, y: centre.y, state: starState(top.status, "top"), name: top.name });
  for (const p of projects) stars.push({ ...leadStar[p.id], ...leadAt[p.id] });
  for (const p of projects) {
    const at = leadAt[p.id];
    const order: string[] = [];
    const walk = (id: string) => {
      order.push(id);
      for (const k of (kids.get(id) ?? []).sort(byHash)) walk(k);
    };
    for (const id of (ringOf.get(p.id) ?? []).sort(byHash)) walk(id);
    for (const id of order) {
      const a = live.get(id)!;
      const o = rel.get(id)!;
      stars.push({ id, kind: "thread", project: p.id, x: at.x + o.x, y: at.y + o.y, state: starState(a.status), name: a.name });
    }
  }

  // Into map pixels: the top lead centred above the rest, a margin round it all.
  const minX = Math.min(...stars.map((s) => s.x), ...projects.map((p) => leadAt[p.id].x - radius[p.id]));
  const maxX = Math.max(...stars.map((s) => s.x), ...projects.map((p) => leadAt[p.id].x + radius[p.id]));
  const minY = Math.min(centre.y, ...stars.map((s) => s.y), ...projects.map((p) => leadAt[p.id].y - radius[p.id]));
  const maxY = Math.max(centre.y, ...stars.map((s) => s.y), ...projects.map((p) => leadAt[p.id].y + radius[p.id]));
  const halfW = Math.max(centre.x - minX, maxX - centre.x, 200);
  const dx = MAP.margin + halfW - centre.x;
  const dy = MAP.margin - minY;
  for (const s of stars) {
    s.x = Math.round(s.x + dx);
    s.y = Math.round(s.y + dy);
  }

  const onMap = new Set(stars.map((s) => s.id));
  const edges: Edge[] = [];
  const tree = (from: string, to: string) => edges.push({ from, to, kind: "tree", live: false, strength: 1 });
  if (top) for (const p of projects) if (!leadStar[p.id].placeholder) tree(top.id, leadStar[p.id].id);
  for (const a of threads) {
    const p = parentOf(a.id);
    tree(p && p !== a.id && onMap.has(p) ? p : leadStar[projectOf(a)!].id, a.id);
  }

  return {
    stars,
    edges,
    clusters: projects.map((p) => ({ project: p.id, name: p.name, lead: leadStar[p.id].id, r: Math.round(radius[p.id]) })),
    width: Math.round(2 * (MAP.margin + halfW)),
    height: Math.round(maxY - minY + 2 * MAP.margin),
  };
}

/** Whether following parents up from `id` comes back to it. */
function loops(id: string, parentOf: (id: string) => string | null, within: ReadonlySet<string>): boolean {
  const seen = new Set<string>();
  for (let at = parentOf(id); at && within.has(at); at = parentOf(at)) {
    if (at === id || seen.has(at)) return true;
    seen.add(at);
  }
  return false;
}

// ---- talk lines ----

/** A talk line is live (a dot moving on it) this long, then fades out by FADE_MIN. */
export const LIVE_MIN = 2;
export const FADE_MIN = 10;

/** The star a traffic entry's end stands for: an agent on the map, a
 *  project (a spawn's `to`: its lead), or a name the guard couldn't place. */
export function starFor(ref: string, stars: readonly Star[], leadOfProject: (projectId: string) => string | null): string | null {
  if (stars.some((s) => s.id === ref)) return ref;
  const lead = leadOfProject(ref);
  if (lead) return lead;
  const named = stars.find((s) => !s.placeholder && s.name.toLowerCase() === ref.toLowerCase());
  return named?.id ?? null;
}

/** The traffic log's last FADE_MIN minutes as talk lines, one per pair of
 *  stars, the newest entry's: live for LIVE_MIN minutes, then fading. */
export function talkEdges(entries: readonly TrafficEntry[], stars: readonly Star[], now: number): Edge[] {
  const leadOf = (projectId: string) => stars.find((s) => s.kind === "lead" && s.project === projectId)?.id ?? null;
  const byPair = new Map<string, Edge>();
  for (const e of entries) {
    const age = (now - e.at) / 60_000;
    if (age > FADE_MIN) continue;
    const from = starFor(e.from, stars, leadOf);
    const to = starFor(e.to, stars, leadOf);
    if (!from || !to || from === to) continue;
    const key = `${from}>${to}`;
    const had = byPair.get(key);
    if (had && had.entry!.at > e.at) continue;
    const live = age <= LIVE_MIN;
    const strength = live ? 1 : Math.max(0, 1 - (age - LIVE_MIN) / (FADE_MIN - LIVE_MIN));
    byPair.set(key, { from, to, kind: "talk", live, strength, entry: e });
  }
  return [...byPair.values()];
}

// ---- stars you've moved ----

export type Positions = Record<string, { x: number; y: number }>;

/** The stars with the places you dragged them to, and the saved places
 *  without those of agents that are gone. */
export function withPositions(stars: readonly Star[], saved: Readonly<Positions>): { stars: Star[]; saved: Positions } {
  const kept: Positions = {};
  const out = stars.map((s) => {
    const p = saved[s.id];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return s;
    kept[s.id] = { x: p.x, y: p.y };
    return { ...s, x: p.x, y: p.y };
  });
  return { stars: out, saved: kept };
}

// ---- drops ----

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Drop =
  | { kind: "handoff"; id: string; to: string }
  | { kind: "stop"; id: string }
  | { kind: "new"; lead: string }
  | { kind: "move"; id: string; x: number; y: number }
  | { kind: "none" };

/** The New task chip's id while it's dragged. */
export const NEW_TASK = "new";

const inside = (p: { x: number; y: number }, r: Rect) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** The lead star nearest `at` within reach, but not `skip` or one in `notIn`. */
export function leadNear(at: { x: number; y: number }, stars: readonly Star[], skip?: string, notIn?: string | null): Star | null {
  let best: Star | null = null;
  let bestD: number = MAP.hit;
  for (const s of stars) {
    if (s.kind !== "lead" || s.id === skip || (notIn && s.project === notIn)) continue;
    const d = Math.hypot(s.x - at.x, s.y - at.y);
    if (d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

/** What dropping star `id` (or the New task chip) at `at` does, all in map
 *  pixels: a thread on another project's lead hands it off, on the stop
 *  dock stops it, anywhere else moves the star; New task on a lead starts a
 *  task there, and anywhere else does nothing. */
export function mapDrop(id: string, at: { x: number; y: number }, stars: readonly Star[], stop: Rect): Drop {
  if (id === NEW_TASK) {
    const lead = leadNear(at, stars);
    return lead ? { kind: "new", lead: lead.id } : { kind: "none" };
  }
  const star = stars.find((s) => s.id === id);
  if (!star) return { kind: "none" };
  if (star.kind === "thread") {
    if (inside(at, stop)) return { kind: "stop", id };
    const lead = leadNear(at, stars, id, star.project);
    if (lead) return { kind: "handoff", id, to: lead.id };
  }
  return { kind: "move", id, x: Math.round(at.x), y: Math.round(at.y) };
}

/** The waiting star after `current`, round to the first. */
export function nextWaiting(stars: readonly Star[], current: string | null): string | null {
  const waiting = stars.filter((s) => s.state === "waiting");
  if (!waiting.length) return null;
  const at = waiting.findIndex((s) => s.id === current);
  return waiting[(at + 1) % waiting.length].id;
}

/** How long ago, short: now, 40s, 6m, 2h, 3d. */
export function ageLabel(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 10) return "now";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

// ---- fitting it to the column, zoom and pan ----

/** The layout whose shape best fits a `vw` × `vh` viewport: every row width
 *  from one cluster a row to all in one, and the one drawn largest wins
 *  (fewer rows on a tie). `build` lays the map out at a row width. */
export function layoutToFit(build: (rowWidth: number, minRadius: number) => MapLayout, vw: number, vh: number): MapLayout {
  const pick = (minRadius: number): { layout: MapLayout; k: number } => {
    const wide = build(Infinity, minRadius);
    const sizes = wide.clusters.map((c) => 2 * c.r);
    let best = { layout: wide, k: Math.min(vw / wide.width, vh / wide.height) };
    if (sizes.length < 2 || vw <= 0 || vh <= 0) return best;
    const total = sizes.reduce((a, b) => a + b, 0) + (sizes.length - 1) * MAP.gap;
    const biggest = Math.max(...sizes);
    for (let rows = 2; rows <= sizes.length; rows++) {
      const l = build(Math.max(biggest, Math.ceil(total / rows)), minRadius);
      const k = Math.min(vw / l.width, vh / l.height);
      if (k > best.k * 1.001) best = { layout: l, k };
    }
    return best;
  };
  return pick(0).layout;
}

/** Where the map sits in its viewport: map point p shows at p·k + (x, y),
 *  in viewport pixels. */
export interface View {
  k: number;
  x: number;
  y: number;
}

export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 2.5;
/** Fitting never blows a small map up past this. */
export const FIT_MAX = 1.25;

const clampK = (k: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, k));

/** The view that shows the whole `w` × `h` map in a `vw` × `vh` viewport, centred. */
export function fitView(w: number, h: number, vw: number, vh: number, pad = 12, padY = pad): View {
  const k = clampK(Math.min((vw - 2 * pad) / w, (vh - 2 * padY) / h, FIT_MAX));
  return { k, x: (vw - w * k) / 2, y: (vh - h * k) / 2 };
}

/** A point in the viewport (pixels from its top left) as a map point. The
 *  one place screen positions become map positions: drags, drops, the dock. */
export function toMapPoint(v: View, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - v.x) / v.k, y: (sy - v.y) / v.k };
}

/** A viewport rectangle as a map rectangle. */
export function toMapRect(v: View, r: Rect): Rect {
  const a = toMapPoint(v, r.x, r.y);
  return { x: a.x, y: a.y, w: r.w / v.k, h: r.h / v.k };
}

/** Zoom by `factor` about viewport point (sx, sy), which stays put. */
export function zoomAt(v: View, factor: number, sx: number, sy: number): View {
  const k = clampK(v.k * factor);
  const at = toMapPoint(v, sx, sy);
  return { k, x: sx - at.x * k, y: sy - at.y * k };
}

/** Labels keep at least their size on screen when zoomed out: what to
 *  multiply them by in map pixels. */
export const labelScale = (k: number) => 1 / Math.min(1, k);

/** At fit zoom the dots shrink faster than their text. Reserve the active
 * label first, then add stationary landmarks only where their labels fit.
 * Orbiting threads keep their accessible name and reveal it on focus. */
export function overviewLabels(stars: Star[], scale: number, active?: string): Set<string> {
  const visible = new Set<string>();
  const taken: { x: number; y: number; half: number }[] = [];
  const current = stars.find((s) => s.id === active);
  const landmarks = stars.filter((s) => s.kind !== "thread" && s !== current);
  if (current) landmarks.unshift(current);
  const dotScale = Math.min(labelScale(scale), 1.7) * scale;
  for (const s of landmarks) {
    const x = s.x * scale;
    const y = s.y * scale + (s.kind === "top" ? 27 : s.kind === "lead" ? 24 : 20) * dotScale;
    const half = s.kind === "thread" ? 70 : 85;
    if (taken.some((r) => Math.abs(r.y - y) < 22 && Math.abs(r.x - x) < r.half + half + 4)) continue;
    taken.push({ x, y, half });
    visible.add(s.id);
  }
  return visible;
}
