// Workflow metrics (S79): what the desktop, the web build and the phone note
// about how they're used, to count on pc (src-tauri/src/metrics/). Small
// events and no content: every string is a token (lowercase letters, digits
// and . _ : -), so a path, a sentence, a prompt, a reply or a project name
// can't be one. An event with any other field, or a string that isn't a
// token, is dropped here and again by the server. Pure, so the phone shares
// it through @shared/… and the tests run it under Node.

export type MetricApp = "desktop" | "web" | "phone";
export type MetricKind = "screen" | "action" | "timing" | "error" | "conn";

export interface MetricEvent {
  /** Epoch ms. */
  t: number;
  app: MetricApp;
  /** The app's version. */
  v?: string;
  /** This launch of the app. */
  sid: string;
  /** The machine it's about (a token of its name). */
  m?: string;
  k: MetricKind;
  /** The screen, action, timing, error's place or connection event. */
  n: string;
  /** A duration: time on a screen, to answer, offline. */
  ms?: number;
  ok?: boolean;
  /** The step a failed action stopped at. */
  step?: string;
  /** How: the reader or the terminal; "waiting" for a fallback from a waiting thread. */
  via?: string;
  /** The screen it came from. */
  from?: string;
  /** An agent's kind, an error's kind, how a project was added. */
  kind?: string;
  /** A count. */
  c?: number;
}

/** What a caller adds to an event's kind and name. */
export type MetricFields = Partial<Pick<MetricEvent, "m" | "ms" | "ok" | "step" | "via" | "from" | "kind" | "c">>;

const TOKEN = /^[a-z0-9][a-z0-9._:-]{0,39}$/;
const APPS: readonly MetricApp[] = ["desktop", "web", "phone"];
const KINDS: readonly MetricKind[] = ["screen", "action", "timing", "error", "conn"];
const TOKEN_KEYS = ["v", "sid", "m", "n", "step", "via", "from", "kind"] as const;
const KEYS = new Set(["t", "app", "k", "ms", "ok", "c", ...TOKEN_KEYS]);
const DAY_MS = 86_400_000;
/** How far back an event may be: the store keeps 90 days. */
export const KEEP_DAYS = 90;
const MAX_MS = 7 * DAY_MS;
const MAX_COUNT = 1_000_000;

export const isToken = (s: unknown): s is string => typeof s === "string" && TOKEN.test(s);

/** A name made a token: `Bazil's Mac` → `bazil-s-mac`; null when nothing's left. */
export function token(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, "-")
    .replace(/^[-._:]+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return isToken(t) ? t : null;
}

const whole = (n: unknown, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;

/** The event if every field is one it may have, with a value it may take;
 *  else null. `now` bounds its time to the 90 days kept and a day ahead. */
export function cleanEvent(raw: unknown, now: number): MetricEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  for (const k of Object.keys(e)) if (!KEYS.has(k) || e[k] === undefined) return null;
  if (!whole(e.t, Number.MAX_SAFE_INTEGER) || e.t < now - KEEP_DAYS * DAY_MS || e.t > now + DAY_MS) return null;
  if (!APPS.includes(e.app as MetricApp) || !KINDS.includes(e.k as MetricKind)) return null;
  if (!isToken(e.sid) || !isToken(e.n)) return null;
  for (const k of TOKEN_KEYS) if (k in e && !isToken(e[k])) return null;
  if ("ms" in e && !whole(e.ms, MAX_MS)) return null;
  if ("c" in e && !whole(e.c, MAX_COUNT)) return null;
  if ("ok" in e && typeof e.ok !== "boolean") return null;
  return { ...(e as unknown as MetricEvent) };
}

/** An event for `app`'s launch `sid`, with the fields that are set. A
 *  duration is rounded to whole ms and kept within a week. */
export function makeEvent(
  base: { app: MetricApp; sid: string; v?: string | null },
  k: MetricKind,
  n: string,
  fields: MetricFields = {},
  now = Date.now(),
): MetricEvent {
  const out: MetricEvent = { t: Math.round(now), app: base.app, sid: base.sid, k, n };
  if (base.v) out.v = base.v;
  for (const [key, val] of Object.entries(fields) as [keyof MetricFields, unknown][]) {
    if (val === undefined || val === null || val === "") continue;
    if (key === "ms" || key === "c") (out as unknown as Record<string, unknown>)[key] = Math.min(Math.max(0, Math.round(val as number)), key === "ms" ? MAX_MS : MAX_COUNT);
    else (out as unknown as Record<string, unknown>)[key] = val;
  }
  return out;
}

/** A launch's id: 8 hex. */
export function sessionId(random: () => number = Math.random): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += Math.floor(random() * 16).toString(16);
  return s;
}

/** The ms until an action that failed counts as tried again. */
export const RETRY_MS = 5 * 60_000;

// ---- the summary pc counts (src-tauri/src/metrics/report.rs) ----

export interface MetricsSummary {
  days: number;
  since: number;
  until: number;
  source: "hub" | "local";
  hubError?: string;
  events: number;
  sessions: number;
  apps: { app: MetricApp; machine: string | null; events: number; sessions: number }[];
  daily: { day: string; desktop: number; web: number; phone: number }[];
  workflows: { app: MetricApp; name: string; count: number; failed: number }[];
  funnels: { name: "new_task" | "needs_you"; steps: { name: string; count: number }[] }[];
  answer: { count: number; medianMs: number | null; p90Ms: number | null; byVia: { via: string; count: number; medianMs: number | null }[] };
  timings: { app: MetricApp; name: string; count: number; medianMs: number | null; p90Ms: number | null }[];
  slowest: { app: MetricApp; name: string; medianMs: number; count: number }[];
  screens: { app: MetricApp; name: string; opens: number; medianMs: number | null; totalMs: number }[];
  abandoned: { path: string; opened: number; finished: number }[];
  fallbacks: { app: MetricApp; from: string; count: number; waiting: number }[];
  /** `last` (epoch ms), its app's `version` then and the `screens` it happens
   *  on most: missing from a server older than they are. */
  errors: { app: MetricApp; name: string; kind: string | null; count: number; last?: number; version?: string | null; screens?: { name: string; count: number }[] }[];
  failedSteps: { app: MetricApp; name: string; step: string; count: number; last?: number }[];
  retries: { app: MetricApp; name: string; count: number }[];
  reconnects: { count: number; offlineMs: number; medianMs: number | null; byMachine: { machine: string; count: number; offlineMs: number }[] };
  /** What became of the tasks (S179); missing from an older server, and when
   *  one app is picked: a task is no app's. */
  tasks?: MetricsTasks;
  /** How Home's questions and Resume went (S192); missing from an older
   *  server, and when Home wasn't used. */
  home?: MetricsHome;
}

export interface MetricsTook {
  count: number;
  medianMs: number | null;
  p90Ms: number | null;
}

/** `firstPick` and `sent` are your own time with the question on screen,
 *  `waited` the rest until its answer arrived. `spans` are the days, or the
 *  weeks of a longer range, oldest first. */
export interface MetricsHome {
  reviews: number;
  visual: number;
  inline: number;
  withThread: number;
  firstPick: MetricsTook;
  sent: MetricsTook;
  waited: MetricsTook;
  context: number;
  later: number;
  returnedDue: number;
  returnedEarly: number;
  returnedChanged: number;
  missing: number;
  sends: number;
  failed: number;
  resumePreview: number;
  resumeThread: number;
  spans: { since: number; until: number; reviews: number; inline: number; firstPick: MetricsTook; sent: MetricsTook }[];
}

/** Of the merged tasks, but for `closed` and `noPr`; `waited`, `waitMs`,
 *  `back` and `nudged` only of the `watched`, seen from their start. */
export interface MetricsTasks {
  merged: number;
  closed: number;
  noPr: number;
  undone: number;
  leadMs: number | null;
  satMs: number | null;
  reviewed: number;
  failedReview: number;
  checked: number;
  failedChecks: number;
  reruns: number;
  watched: number;
  waited: number;
  waitMs: number | null;
  back: number;
  nudged: number;
  agents: { agent: string; model: string | null; merged: number; leadMs: number | null; reviewed: number; failedReview: number }[];
}

/** A duration as the report says it: 850ms, 12s, 1m 20s, 4m, 1h 5m. */
export function durationText(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`;
}

/** What a funnel step reads as, e.g. "thread_opened" → "thread opened". */
export const words = (name: string) => name.replace(/[._]/g, " ");
