// The browser preview's scheduled tasks (S93's shapes): one running, two
// scheduled, one whose last run failed and one paused, so the Automations
// page shows each of its groups (S129). The made-up team's projects, as in
// mock.ts.
import type { ScheduleListing, ScheduledTask } from "./schedules";

const HOME = "/Users/dev/code";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** The next h:m at or after `now`, on one of `days` (0 Sunday) if given. */
function next(now: number, hour: number, minute: number, days?: number[]): number {
  const d = new Date(now);
  for (let i = 0; i < 8; i++) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, hour, minute).getTime();
    if (t >= now && (!days || days.includes(new Date(t).getDay()))) return t;
  }
  return now + DAY;
}

export function mockSchedules(): ScheduleListing {
  const now = Date.now();
  const task = (t: Partial<ScheduledTask> & Pick<ScheduledTask, "id" | "name" | "schedule" | "nextRun">, repo: string): ScheduledTask => ({
    prompt: "",
    repo: `${HOME}/${repo}`,
    agent: "claude",
    where: "main",
    enabled: true,
    runs: [],
    createdAt: now - 30 * DAY,
    updatedAt: now - 2 * DAY,
    ...t,
  });
  const from = new Date(now);
  from.setHours(8, 0, 0, 0);
  const everyTwo = from.getTime() + Math.ceil((now - from.getTime()) / (120 * MIN)) * 120 * MIN;
  return {
    runner: "app",
    tasks: [
      task(
        {
          id: "t1",
          name: "Search index refresh",
          prompt: "Rebuild the search synonyms from last week's queries, and open a PR if they changed.",
          schedule: { kind: "hours", every: 2, from: from.getTime() },
          nextRun: everyTwo,
          runs: [{ due: now - 4 * MIN, at: now - 4 * MIN, outcome: "started", agent: "a1", thread: "Search Synonyms" }],
        },
        "storefront",
      ),
      task(
        {
          id: "t2",
          name: "Nightly triage",
          prompt: "Read yesterday's new issues, label them, and list the ones that need me.",
          schedule: { kind: "daily", hour: 9, minute: 0 },
          nextRun: next(now, 9, 0),
          runs: [{ due: now - 8 * 60 * MIN, at: now - 8 * 60 * MIN, outcome: "started", agent: "a5", thread: "Product URL Slugs" }],
        },
        "storefront",
      ),
      task(
        {
          id: "t3",
          name: "Lighthouse audit",
          prompt: "Run Lighthouse on the home and pricing pages and fix anything under 95.",
          schedule: { kind: "weekly", day: 5, hour: 18, minute: 0 },
          nextRun: next(now, 18, 0, [5]),
          where: "new",
        },
        "marketing-site",
      ),
      task(
        {
          id: "t4",
          name: "Invoice batch check",
          prompt: "Check last night's invoice batch totals against Stripe.",
          schedule: { kind: "weekdays", hour: 7, minute: 30 },
          nextRun: next(now, 7, 30, [1, 2, 3, 4, 5]),
          runs: [{ due: now - 10 * 60 * MIN, at: now - 10 * 60 * MIN, outcome: "failed", why: "billing-api has uncommitted changes" }],
        },
        "billing-api",
      ),
      task(
        {
          id: "t5",
          name: "Dependency bump",
          prompt: "Bump minor versions, run the tests, and open a PR.",
          schedule: { kind: "weekly", day: 1, hour: 10, minute: 0 },
          nextRun: next(now, 10, 0, [1]),
          enabled: false,
          where: "reuse",
        },
        "design-system",
      ),
    ],
  };
}
