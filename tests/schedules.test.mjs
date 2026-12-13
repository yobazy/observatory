import test from 'node:test';
import assert from 'node:assert/strict';
import { draftOf, formOf, runText, scheduleText, untagged, withAutomationTags } from '../src/nebula/schedules.ts';

const form = (over = {}) => ({
  name: ' Nightly triage ',
  prompt: 'Triage the new issues',
  repo: '/repos/plantwise',
  agent: 'claude',
  kind: 'daily',
  time: '9:05',
  every: 3,
  day: 1,
  where: 'main',
  onlyIf: '  ',
  enabled: true,
  ...over,
});

test('the form becomes the draft the machine saves, each kind of schedule', () => {
  const now = new Date(2026, 11, 13, 15, 0).getTime();
  assert.deepEqual(draftOf(form(), now), {
    draft: {
      id: null,
      name: 'Nightly triage',
      prompt: 'Triage the new issues',
      repo: '/repos/plantwise',
      agent: 'claude',
      schedule: { kind: 'daily', hour: 9, minute: 5 },
      where: 'main',
      onlyIf: null,
      enabled: true,
    },
  });
  assert.deepEqual(draftOf(form({ kind: 'weekly', day: 0, time: '17:30' }), now).draft.schedule, { kind: 'weekly', day: 0, hour: 17, minute: 30 });
  // Every N hours counts from that time today, on this machine's clock.
  assert.deepEqual(draftOf(form({ kind: 'hours', every: 4, time: '08:00' }), now).draft.schedule, {
    kind: 'hours',
    every: 4,
    from: new Date(2026, 11, 13, 8, 0).getTime(),
  });
  assert.equal(draftOf(form({ onlyIf: ' gh pr list | grep . ' }), now).draft.onlyIf, 'gh pr list | grep .');
});

test('a form missing what a run needs says what', () => {
  const now = 0;
  assert.deepEqual(draftOf(form({ name: ' ' }), now), { error: 'Name it.' });
  assert.deepEqual(draftOf(form({ prompt: '' }), now), { error: 'What should the agent do? The prompt is empty.' });
  assert.deepEqual(draftOf(form({ repo: '' }), now), { error: 'Pick the project it runs in.' });
  assert.deepEqual(draftOf(form({ time: '24:00' }), now), { error: 'Give the time as hours and minutes, like 9:00 or 17:30.' });
  assert.deepEqual(draftOf(form({ time: 'nine' }), now), { error: 'Give the time as hours and minutes, like 9:00 or 17:30.' });
  assert.deepEqual(draftOf(form({ kind: 'hours', every: 0 }), now), { error: 'Every 1 to 168 hours.' });
});

test('a saved task reads back into the form as it was', () => {
  const now = new Date(2026, 11, 13, 15, 0).getTime();
  const f = form({ name: 'Bump', kind: 'hours', every: 6, time: '07:15', where: 'reuse', onlyIf: 'test -f x' });
  const { draft } = draftOf(f, now);
  const task = { ...draft, id: 's1', onlyIf: draft.onlyIf, nextRun: null, runs: [], createdAt: 0, updatedAt: 0 };
  assert.deepEqual(formOf(task), { ...f, id: 's1', name: 'Bump', every: 6, day: 1 });
});

test('a schedule and a run read in words', () => {
  assert.equal(scheduleText({ kind: 'daily', hour: 9, minute: 0 }), 'Every day at 9:00 am');
  assert.equal(scheduleText({ kind: 'weekdays', hour: 17, minute: 30 }), 'Weekdays at 5:30 pm');
  assert.equal(scheduleText({ kind: 'weekly', day: 1, hour: 8, minute: 0 }), 'Mondays at 8:00 am');
  assert.equal(scheduleText({ kind: 'hours', every: 3, from: new Date(2026, 11, 13, 6, 0).getTime() }), 'Every 3 hours from 6:00 am');
  assert.equal(runText({ due: 0, at: 0, outcome: 'skipped', why: 'check said no' }), 'Skipped: check said no');
  assert.equal(runText({ due: 0, at: 0, outcome: 'started' }), 'Started');
});

test('threads a task made get the automation tag once, and not where you set tags yourself', () => {
  const task = (repo, agents) => ({ repo, runs: agents.map((agent) => ({ due: 0, at: 0, outcome: 'started', agent })) });
  const tasks = [task('/repos/a', ['a1', 'a2', 'gone', 'a3']), task('/repos/b', ['b1', 'a1'])];
  const prefs = {
    threadTags: {
      a2: { tags: [], by: 'you', at: 1 },
      a3: { tags: ['bug'], by: 'prompt', at: 1 },
    },
  };
  const has = (id) => id !== 'gone';
  const want = untagged(tasks, prefs, has);
  assert.deepEqual(want, [
    { agent: 'a1', repo: '/repos/a' },
    { agent: 'a3', repo: '/repos/a' },
    { agent: 'b1', repo: '/repos/b' },
  ]);
  const next = withAutomationTags(prefs, want, 5);
  assert.deepEqual(next.threadTagLists, { '/repos/a': ['automation'], '/repos/b': ['automation'] });
  assert.deepEqual(next.threadTags.a1, { tags: ['automation'], by: 'you', at: 5 });
  assert.deepEqual(next.threadTags.a3, { tags: ['bug', 'automation'], by: 'you', at: 5 });
  assert.deepEqual(next.threadTags.a2, { tags: [], by: 'you', at: 1 });
  // Done once: nothing more to tag.
  assert.deepEqual(untagged(tasks, next, has), []);
});
