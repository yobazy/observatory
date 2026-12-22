// The morning brief's card (S98), worked out free of React Native: the
// brief the assistant's home sent (`read_brief`, serve/brief.rs), whether
// it shows (sent today, not put away), its headline as the push said it,
// and where each row opens. Pure, so the tests run under Node.

export interface BriefItem {
  project: string;
  thread: string;
  /** Its agent id, on `machine` (the home's when none); none for a thread a phone noted. */
  agent: string | null;
  machine: string | null;
  said: string | null;
}

export interface BriefTop {
  text: string;
  project: string | null;
  score: number;
  machine: string | null;
}

export interface Brief {
  /** YYYY-MM-DD, local to the home. */
  day: string;
  at: number;
  finished: BriefItem[];
  waiting: BriefItem[];
  /** Pipelines that failed in the quiet hours (S148): `thread` says which and where, `said` its error. */
  failed: BriefItem[];
  top: BriefTop | null;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

function item(x: unknown): BriefItem | null {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o.thread !== "string") return null;
  return { project: str(o.project) ?? "", thread: o.thread, agent: str(o.agent), machine: str(o.machine), said: str(o.said) };
}

/** `read_brief`'s answer: its brief, or null (none yet, or an older serve). */
export function readBrief(x: unknown): Brief | null {
  const b = (x as { brief?: Record<string, unknown> } | null)?.brief;
  if (!b || typeof b.day !== "string") return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.map(item).filter((i): i is BriefItem => !!i) : []);
  const t = b.top as Record<string, unknown> | null | undefined;
  return {
    day: b.day,
    at: typeof b.at === "number" ? b.at : 0,
    finished: list(b.finished),
    waiting: list(b.waiting),
    // The workflow's name comes as the project, and the failure names it too.
    failed: list(b.failed).map((i) => ({ ...i, project: "" })),
    top: t && typeof t.text === "string" ? { text: t.text, project: str(t.project), score: typeof t.score === "number" ? t.score : 0, machine: str(t.machine) } : null,
  };
}

/** Shown on the day it was sent, until put away. */
export const briefShows = (b: Brief | null, today: string, putAway: string | null): b is Brief => !!b && b.day === today && putAway !== b.day;

/** "2 finished overnight · 1 waits on you · 1 pipeline failed", as the push's title said it. */
export function briefHeadline(b: Brief): string {
  const parts: string[] = [];
  if (b.finished.length) parts.push(`${b.finished.length} finished overnight`);
  if (b.waiting.length) parts.push(`${b.waiting.length} wait${b.waiting.length === 1 ? "s" : ""} on you`);
  if (b.failed.length) parts.push(`${b.failed.length} pipeline${b.failed.length === 1 ? "" : "s"} failed`);
  return parts.length ? parts.join(" · ") : "Nothing finished, nothing waits on you";
}

/** The paired machine a row is on: the one its name matches, else the home. */
export function hostOfItem<H extends { id: string; name: string; machine?: string | null }>(hosts: H[], homeId: string, i: Pick<BriefItem, "machine">): H | null {
  if (!i.machine) return hosts.find((h) => h.id === homeId) ?? null;
  const m = i.machine.toLowerCase();
  return hosts.find((h) => (h.machine ?? h.name).toLowerCase() === m || h.name.toLowerCase() === m) ?? null;
}
