import test from 'node:test';
import assert from 'node:assert/strict';
import { jobList } from '../src/nebula/automations.ts';
import { cadenceGroup, cadenceGroups, cadenceLine } from '../src/nebula/cadence.ts';

const MIN = 60_000;
/** Monday 14 Dec 2026, 5:30 pm, local time. */
const NOW = new Date(2026, 11, 14, 17, 30).getTime();

const task = (over) => ({
  id: over.name,
  prompt: 'p',
  repo: '/r',
  agent: 'claude',
  where: 'main',
  enabled: true,
  runs: [],
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const daily = task({ name: 'Triage', schedule: { kind: 'daily', hour: 9, minute: 0 }, nextRun: new Date(2026, 11, 15, 9, 0).getTime() });
const hourly = task({
  name: 'Inbox sweep',
  schedule: { kind: 'hours', every: 1, from: new Date(2026, 11, 14, 8, 0).getTime() },
  nextRun: new Date(2026, 11, 14, 18, 0).getTime(),
});
const paused = task({ name: 'Bump deps', schedule: { kind: 'daily', hour: 9, minute: 0 }, enabled: false, nextRun: new Date(2026, 11, 15, 9, 0).getTime() });

const loaded = (extra) => `gui/501/x = {\n\tstate = not running\n\truns = 40\n${extra}\n}`;
const raw = (label, plist, launchctl, minsAgo, tail = []) => ({
  label,
  plistPath: `/p/${label}.plist`,
  plist,
  launchctl,
  lastWrite: NOW - minsAgo * MIN,
  tail,
});
/** The rows as the page gets them, watched for a day so staleness can show. */
const jobs = (...raws) => {
  const watches = Object.fromEntries(raws.map((r) => [r.label, { since: NOW - 24 * 60 * MIN, runs: 40, ranAt: null }]));
  return jobList({ jobs: raws, config: null }, ['com.dev.'], NOW, watches).jobs;
};
const byLabel = (list) => Object.fromEntries(list.map((j) => [j.label, j]));
const launchd = byLabel(
  jobs(
    raw('com.dev.hourly', { StartCalendarInterval: { Minute: 0 } }, loaded('\tlast exit code = 0'), 30),
    raw('com.dev.backup', { StartCalendarInterval: { Hour: 2, Minute: 30 } }, loaded('\tlast exit code = 1'), 900),
    raw('com.dev.gone', { StartInterval: 3600 }, 'Could not find service "com.dev.gone" in domain for user gui: 501', 4000),
    raw('com.dev.inbox', { StartInterval: 120 }, loaded('\tlast exit code = 0'), 60),
    raw('com.dev.gateway', { KeepAlive: true }, loaded('\tpid = 4242\n\tlast exit code = (never exited)'), 1),
  ),
);

test('cadence: a daily task reads its time and tomorrow\'s run', () => {
  assert.equal(cadenceLine(daily, NOW), 'Every day at 9:00 am · next run tomorrow at 9:00 am');
});

test('cadence: an hourly task and an hourly launchd job read their next run in minutes', () => {
  assert.equal(cadenceLine(hourly, NOW), 'Every hour from 8:00 am · next run in 30 min');
  assert.equal(cadenceLine(launchd['com.dev.hourly'], NOW), 'Hourly at :00 · next run in 30 min');
});

test('cadence: a paused task says paused, not its next run', () => {
  assert.equal(cadenceLine(paused, NOW), 'Every day at 9:00 am · paused');
});

test('cadence: a job launchd doesn\'t have says it won\'t run, a stale one is overdue, always-on has no next run', () => {
  assert.equal(cadenceLine(launchd['com.dev.gone'], NOW), "Every 1 h · not loaded, so it won't run");
  assert.equal(cadenceLine(launchd['com.dev.inbox'], NOW), 'Every 2 min · overdue');
  assert.equal(cadenceLine(launchd['com.dev.gateway'], NOW), 'Always on');
  // Failing, but launchd still starts it on time.
  assert.equal(cadenceLine(launchd['com.dev.backup'], NOW), 'Daily at 2:30 am · next run tomorrow at 2:30 am');
});

test('cadence: a task asked to run now reads starting soon', () => {
  assert.equal(cadenceLine({ ...daily, runNow: NOW }, NOW), 'Every day at 9:00 am · starting soon');
});

test('groups: background jobs fall into running, scheduled and not running, in that order, empty ones left out', () => {
  const groups = cadenceGroups(Object.values(launchd));
  assert.deepEqual(
    groups.map((g) => [g.title, g.jobs.map((j) => j.label)]),
    [
      ['Running', ['com.dev.gateway']],
      ['Scheduled', ['com.dev.hourly']],
      // jobList's order: failing, then not loaded, then stale.
      ['Not running', ['com.dev.backup', 'com.dev.gone', 'com.dev.inbox']],
    ],
  );
  assert.deepEqual(
    cadenceGroups([launchd['com.dev.hourly']]).map((g) => g.title),
    ['Scheduled'],
  );
});

test('groups: a scheduled job mid-run (a pid, healthy) is running', () => {
  assert.equal(cadenceGroup({ ...launchd['com.dev.hourly'], pid: 77 }), 'running');
});

test('groups: a paused task or one whose last run failed is not running; one starting or with its thread working is running', () => {
  const failed = { ...daily, runs: [{ due: NOW - MIN, at: NOW - MIN, outcome: 'failed', why: 'no such repo' }] };
  const started = { ...daily, runs: [{ due: NOW - MIN, at: NOW - MIN, outcome: 'started', agent: 'a1' }] };
  assert.equal(cadenceGroup(paused), 'not running');
  assert.equal(cadenceGroup(failed), 'not running');
  assert.equal(cadenceGroup(daily), 'scheduled');
  assert.equal(cadenceGroup(started), 'scheduled');
  assert.equal(cadenceGroup(started, new Set(['a1'])), 'running');
  assert.equal(cadenceGroup({ ...daily, runNow: NOW }), 'running');
  assert.equal(cadenceGroup({ ...daily, runs: [{ due: NOW, at: NOW, outcome: 'starting' }] }), 'running');
});
