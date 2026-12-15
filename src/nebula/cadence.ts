// A scheduled job's cadence as one sentence, and which group it sits in on
// the Automations page (S129): "Every day at 9:00 am · next run tomorrow at
// 9:00 am", under Running, Scheduled or Not running. Both kinds of job: the
// Mac's launchd jobs (automations.ts) and scheduled tasks (schedules.ts).
// Its own module because schedules.ts already imports automations.ts.
// Value imports name their .ts files: the tests load this module in Node.
import { until, type Job } from "./automations.ts";
import { lastRun, scheduleText, type ScheduledTask } from "./schedules.ts";

export type CadenceJob = Pick<Job, "schedule" | "nextRun" | "health" | "pid"> | ScheduledTask;

export type CadenceGroup = "running" | "scheduled" | "not running";

/** The groups in the order the page shows them. */
export const CADENCE_GROUPS: { id: CadenceGroup; title: string }[] = [
  { id: "running", title: "Running" },
  { id: "scheduled", title: "Scheduled" },
  { id: "not running", title: "Not running" },
];

const isTask = (j: CadenceJob): j is ScheduledTask => typeof j.schedule !== "string";

/** The next run after the cadence: "next run in 5 min", "next run tomorrow
 *  at 9:00 am", "due now", "overdue". */
function nextText(ms: number | null, now: number, stale: boolean): string | null {
  if (ms == null) return null;
  const words = until(ms, now, stale);
  if (words === "Due now" || words === "Overdue") return words.toLowerCase();
  if (words === "Any moment") return "next run any moment";
  // "In 3 min", "At 2:30 am", "Tomorrow at …" read lower case mid-sentence;
  // a date ("Wed, Dec 17 at …") keeps its capital.
  return `next run ${/^(In|At|Tomorrow) /.test(words) ? words[0].toLowerCase() + words.slice(1) : words}`;
}

/** When the job runs and when it runs next, in one line. */
export function cadenceLine(job: CadenceJob, now: number): string {
  if (isTask(job)) {
    const every = scheduleText(job.schedule);
    if (job.runNow) return `${every} · starting soon`;
    if (!job.enabled) return `${every} · paused`;
    const next = nextText(job.nextRun, now, false);
    return next ? `${every} · ${next}` : every;
  }
  if (job.health === "not loaded") return `${job.schedule} · not loaded, so it won't run`;
  const next = nextText(job.nextRun, now, job.health === "stale");
  return next ? `${job.schedule} · ${next}` : job.schedule;
}

/** Running: at it now (an always-on job up, a run mid-way, a task starting
 *  or its thread working). Not running: paused, not loaded, stale or
 *  failing. Scheduled: the rest. `working` is the threads working now. */
export function cadenceGroup(job: CadenceJob, working: ReadonlySet<string> = new Set()): CadenceGroup {
  if (isTask(job)) {
    if (!job.enabled) return "not running";
    const last = lastRun(job);
    if (job.runNow || last?.outcome === "starting" || (last?.agent && working.has(last.agent))) return "running";
    return last?.outcome === "failed" ? "not running" : "scheduled";
  }
  switch (job.health) {
    case "running":
    case "running with errors":
      return "running";
    case "failing":
    case "not loaded":
    case "stale":
      return "not running";
    case "ok":
      return job.pid != null ? "running" : "scheduled";
  }
}

/** The jobs in their groups, each in the order given; empty groups left out. */
export function cadenceGroups<J extends CadenceJob>(
  jobs: J[],
  working?: ReadonlySet<string>,
): { id: CadenceGroup; title: string; jobs: J[] }[] {
  return CADENCE_GROUPS.map((g) => ({ ...g, jobs: jobs.filter((j) => cadenceGroup(j, working) === g.id) })).filter((g) => g.jobs.length);
}
