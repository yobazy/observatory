import test from 'node:test';
import assert from 'node:assert/strict';
import { assignment, complete, current, lane, parsePlan, reported, revise, template } from '../src/nebula/sharedTasks.ts';

const task = (steps = template(true)) => ({ id: 't', project: 'p', title: 'Improve onboarding', steps });
const start = t => ({ ...t, run: { ...assignment(t, 'abc'), thread: 'thread', token: 'abc' } });

test('only successful, ordered reports for this run move the board, up to the human gate', () => {
  assert.equal(lane(task()), 'backlog');
  const t = start(task());
  assert.equal(lane(t), 'working');
  assert.equal(reported(t, 'TASK-other 1 done\nTASK-abc 2 premature\nTASK-abc 1 '), t);
  const check = reported(t, 'TASK-abc 1 implemented');
  assert.equal(lane(check), 'review');
  const mine = reported(check, 'TASK-abc 1 implemented\nTASK-abc 2 30 tests passed\nTASK-abc 3 approved');
  assert.equal(lane(mine), 'needs');
  assert.equal(mine.steps[1].note, '30 tests passed');
  assert.equal(mine.run, undefined);
  assert.throws(() => start(mine));
  assert.equal(lane(complete(mine)), 'ready');
  assert.equal(current(t), 0);
});

test('decisions are dependencies and their answers go to the next agent', () => {
  const t = task([{ owner: 'decide', text: 'Choose flow' }, ...template(true)]);
  assert.equal(lane({ ...t, later: true }), 'backlog');
  const job = assignment(complete(t, 'Checklist'), 'id');
  assert.match(job.prompt, /Checklist/);
  assert.doesNotMatch(job.prompt, /sign off/);
  assert.equal(job.end, 3);
});

test('requesting changes keeps completed work and requires another human sign-off', () => {
  const t = complete(complete(task()));
  const fixed = revise(t, 'Fix keyboard focus');
  assert.equal(current(fixed), 2);
  assert.equal(fixed.steps[2].text, 'Fix keyboard focus');
  assert.equal(lane(complete(complete(fixed))), 'needs');
  assert.equal(lane(complete(complete(task(template(false))))), 'ready');
});

test('human-only tasks can be deferred and completed without a thread', () => {
  const t = task([{ owner: 'do', text: 'Call client' }]);
  assert.equal(lane(t), 'needs');
  assert.equal(lane({ ...t, later: true }), 'backlog');
  assert.equal(lane(complete(t)), 'ready');
});

test('a planner cannot inject completion, links or unknown owners', () => {
  const steps = parsePlan('[{"owner":"work","text":"draft","done":true,"thread":"evil"}]', true);
  assert.deepEqual(steps[0], { owner: 'work', text: 'draft' });
  assert.equal(steps[1].owner, 'verify');
  for (const raw of ['[]','[null]','[{"owner":"constructor","text":"x"}]','[{"owner":"work","text":" "}]']) assert.throws(() => parsePlan(raw, false));
});
