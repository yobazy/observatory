// Scheduled agent tasks (S93): a prompt that runs in a project on a
// schedule, as an ordinary thread. The machine keeps and runs them
// (src-tauri schedules/, `schedules.json` in the config folder); this is the
// pure part the Automations page reads: the shapes, a schedule in words, a
// run's outcome in words, the form's draft, and which threads a task made
// that still want the `automation` tag. Kept free of the app so its tests
// run under plain Node.
// Value imports name their .ts files: the tests load this module in Node.
import { clock } from "./automations.ts";
import { addTag, tagThreads, type ThreadTagPrefs } from "./threadtags.ts";

export type Schedule =
  | { kind: "daily"; hour: number; minute: number }
  | { kind: "weekdays"; hour: number; minute: number }
  | { kind: "hours"; every: number; from: number }
  | { kind: "weekly"; day: number; hour: number; minute: number };

/** Where a run's thread works: the main checkout, a new worktree each run,
 *  or one worktree reused. */
export type Place = "main" | "new" | "reuse";

export interface ScheduleRun {
  due: number;
  at: number;
  outcome: "starting" | "started" | "skipped" | "missed" | "failed";
  why?: string;
  agent?: string;
  thread?: string;
  now?: boolean;
}

export interface ScheduledTask {
  id: string;
  name: string;
  prompt: string;
  repo: string;
  agent: string;
  schedule: Schedule;
  where: Place;
  onlyIf?: string;
  enabled: boolean;
  nextRun: number | null;
  runNow?: number;
  worktree?: string;
  runs: ScheduleRun[];
  createdAt: number;
  updatedAt: number;
}

export interface ScheduleListing {
  tasks: ScheduledTask[];
  /** Who starts runs on this machine now. */
  runner: "serve" | "app" | null;
}

export const SCHEDULES_EVENT = "observatory://schedules";
export const AUTOMATION_TAG = "automation";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const PLACE_LABEL: Record<Place, string> = {
  main: "The main checkout",
  new: "A new worktree each run",
  reuse: "One worktree, reused",
};

/** "Every day at 9:00 am", "Weekdays at …", "Every 3 hours from …",
 *  "Mondays at …". */
export function scheduleText(s: Schedule): string {
  switch (s.kind) {
    case "daily":
      return `Every day at ${clock(s.hour, s.minute)}`;
    case "weekdays":
      return `Weekdays at ${clock(s.hour, s.minute)}`;
    case "weekly":
      return `${DAYS[s.day] ?? "?"}s at ${clock(s.hour, s.minute)}`;
    case "hours": {
      const d = new Date(s.from);
      const from = clock(d.getHours(), d.getMinutes());
      return s.every === 1 ? `Every hour from ${from}` : `Every ${s.every} hours from ${from}`;
    }
  }
}

/** The newest run, if any. */
export function lastRun(t: ScheduledTask): ScheduleRun | null {
  return t.runs.length ? t.runs[t.runs.length - 1] : null;
}

export const OUTCOME_LABEL: Record<ScheduleRun["outcome"], string> = {
  starting: "Starting…",
  started: "Started",
  skipped: "Skipped",
  missed: "Missed",
  failed: "Failed",
};

/** A run's outcome in a few words: "Started", "Skipped: check said no". */
export function runText(r: ScheduleRun): string {
  const label = OUTCOME_LABEL[r.outcome] ?? r.outcome;
  if (!r.why) return label;
  return r.outcome === "started" ? `${label} (${r.why})` : `${label}: ${r.why}`;
}

export type RunTone = "green" | "orange" | "red";

export function runTone(r: ScheduleRun | null): RunTone | null {
  if (!r) return null;
  return r.outcome === "failed" ? "red" : r.outcome === "started" || r.outcome === "starting" ? "green" : "orange";
}

/** What the form holds, before it's a draft. */
export interface ScheduleForm {
  id?: string;
  name: string;
  prompt: string;
  repo: string;
  agent: string;
  kind: Schedule["kind"];
  /** "HH:MM", the time of day (or, every N hours, the first one today). */
  time: string;
  every: number;
  day: number;
  where: Place;
  onlyIf: string;
  enabled: boolean;
}

/** The time a form's "HH:MM" names, or null. */
export function parseTime(text: string): { hour: number; minute: number } | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(text);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

/** The form as the machine saves it (`schedules_save`), or why it can't be.
 *  Every N hours counts from that time today, on this machine's clock. */
export function draftOf(f: ScheduleForm, now: number): { draft: Record<string, unknown> } | { error: string } {
  if (!f.name.trim()) return { error: "Name it." };
  if (!f.prompt.trim()) return { error: "What should the agent do? The prompt is empty." };
  if (!f.repo) return { error: "Pick the project it runs in." };
  const t = parseTime(f.time);
  if (!t) return { error: "Give the time as hours and minutes, like 9:00 or 17:30." };
  let schedule: Schedule;
  if (f.kind === "hours") {
    const every = Math.round(f.every);
    if (!(every >= 1 && every <= 168)) return { error: "Every 1 to 168 hours." };
    const d = new Date(now);
    const from = new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.hour, t.minute).getTime();
    schedule = { kind: "hours", every, from };
  } else if (f.kind === "weekly") {
    schedule = { kind: "weekly", day: f.day, ...t };
  } else {
    schedule = { kind: f.kind, ...t };
  }
  return {
    draft: {
      id: f.id ?? null,
      name: f.name.trim(),
      prompt: f.prompt.trim(),
      repo: f.repo,
      agent: f.agent,
      schedule,
      where: f.where,
      onlyIf: f.onlyIf.trim() || null,
      enabled: f.enabled,
    },
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A task back in the form, to edit it. */
export function formOf(t: ScheduledTask): ScheduleForm {
  const s = t.schedule;
  const at = s.kind === "hours" ? new Date(s.from) : null;
  const time = at ? `${pad(at.getHours())}:${pad(at.getMinutes())}` : s.kind === "hours" ? "09:00" : `${pad(s.hour)}:${pad(s.minute)}`;
  return {
    id: t.id,
    name: t.name,
    prompt: t.prompt,
    repo: t.repo,
    agent: t.agent,
    kind: s.kind,
    time,
    every: s.kind === "hours" ? s.every : 3,
    day: s.kind === "weekly" ? s.day : 1,
    where: t.where,
    onlyIf: t.onlyIf ?? "",
    enabled: t.enabled,
  };
}

/** The threads the tasks made that should get the `automation` tag now
 *  (with their project's repo): ones the daemon still has and no one has
 *  tagged, or that only the tagging prompt has. A thread you've tagged
 *  yourself is left as you set it, so taking the tag off sticks. */
export function untagged(tasks: ScheduledTask[], prefs: ThreadTagPrefs, has: (agentId: string) => boolean): { agent: string; repo: string }[] {
  const out: { agent: string; repo: string }[] = [];
  for (const t of tasks)
    for (const r of t.runs) {
      if (!r.agent || !has(r.agent) || out.some((o) => o.agent === r.agent)) continue;
      const rec = prefs.threadTags?.[r.agent];
      if (!rec || (rec.by === "prompt" && !rec.tags.includes(AUTOMATION_TAG))) out.push({ agent: r.agent, repo: t.repo });
    }
  return out;
}

/** The prefs with those threads tagged `automation`, and the tag in their
 *  projects' lists so it shows as a chip. */
export function withAutomationTags<P extends ThreadTagPrefs>(prefs: P, threads: { agent: string; repo: string }[], at = Date.now()): P {
  let next = prefs;
  for (const { agent, repo } of threads) {
    next = addTag(next, repo, AUTOMATION_TAG) ?? next;
    next = tagThreads(next, [agent], AUTOMATION_TAG, true, at);
  }
  return next;
}
