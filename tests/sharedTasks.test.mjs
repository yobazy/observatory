import test from 'node:test';
import assert from 'node:assert/strict';
import { assignment, changed, complete, current, heldUp, lane, markDone, parseBoard, parsePlan, reported, revise, template } from '../src/nebula/sharedTasks.ts';

const task = (steps = template(true)) => ({ id: 't', project: 'p', title: 'Improve onboarding', steps });
const start = t => ({ ...t, run: { ...assignment(t, 'abc'), thread: 'thread', token: 'abc' } });

test('only successful, ordered reports for this run move the board, up to the human gate', () => {
  assert.equal(lane(task()), 'backlog');
  const t = start(task());
  assert.equal(lane(t), 'working');
  assert.equal(reported(t, 'TASK-other 1 done: x\nTASK-abc 2 done: premature\nTASK-abc 1 '), t);
  const check = reported(t, 'TASK-abc 1 done: implemented');
  assert.equal(lane(check), 'review');
  const mine = reported(check, 'TASK-abc 1 done: implemented\nTASK-abc 2 done: 30 tests passed\nTASK-abc 3 done: approved');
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

const NOW = 2_000_000_000_000;
const IN = { landed: true, reached: true };
const thread = (status, ago = 60_000, more = {}) => ({ status, status_changed_at: NOW - ago, archived: false, ...more });
const sent = (ago = 120_000) => {
  const t = task();
  return { ...t, steps: t.steps.map((s, i) => (i < 2 ? { ...s, thread: 'a1' } : s)), run: { token: 'abc', thread: 'a1', end: 2, at: NOW - ago } };
};

test('an agent step whose thread asks something waits on you', () => {
  assert.equal(heldUp(sent(), thread('running'), NOW), null);
  assert.equal(heldUp(sent(), thread('needs_feedback', 0), NOW), 'Its thread is waiting on you');
  assert.equal(lane(sent(), true), 'needs');
});

test('a turn that ends with no report waits on you once the report has had time to arrive', () => {
  assert.equal(heldUp(sent(), thread('finished', 29_000), NOW), null);
  assert.equal(heldUp(sent(), thread('finished', 30_000), NOW), 'Its thread stopped without reporting this step');
  // Sent to a thread that finished its last work long ago: it hasn't started on this yet.
  assert.equal(heldUp(sent(5_000), thread('finished', 3_600_000), NOW), null);
});

test('a thread away with its machine holds nothing up, nor does one on a step of yours or a task put off', () => {
  assert.equal(heldUp(sent(), undefined, NOW), null);
  assert.equal(heldUp({ ...sent(), later: true }, thread('needs_feedback'), NOW), null);
  assert.equal(heldUp(complete(complete(sent())), thread('needs_feedback'), NOW), null);
});

test('a linked thread that finishes asks you to look, and an archived one says so', () => {
  const linked = { ...sent(), run: undefined };
  assert.equal(heldUp(linked, thread('finished', 0), NOW), 'Its thread finished. Look it over, then mark the step complete');
  assert.equal(heldUp(linked, thread('running', 0, { archived: true }), NOW), 'Its thread was archived with this step open');
});

test('a thread that is gone waits on you, once every machine is in and a new one has had time to be listed', () => {
  assert.equal(heldUp(sent(), undefined, NOW, IN), 'Its thread is gone with this step open');
  assert.equal(heldUp({ ...sent(), run: undefined }, undefined, NOW, IN), 'Its thread is gone with this step open');
  assert.equal(heldUp(sent(), undefined, NOW, { ...IN, landed: false }), null);
  assert.equal(heldUp(sent(5_000), undefined, NOW, IN), null);
});

test('a thread that never starts, or stops with an error, waits on you', () => {
  const HOUR = 3_600_000;
  assert.equal(heldUp(sent(HOUR), thread('fresh', HOUR), NOW), "Its thread hasn't started on this step");
  assert.equal(heldUp(sent(HOUR), thread('fresh', 60_000), NOW), null);
  assert.equal(heldUp(sent(60_000), thread('fresh', HOUR), NOW), null);
  assert.equal(heldUp(sent(HOUR), thread('terminated', 30_000), NOW), 'Its thread stopped without reporting this step');
});

test('a report in the form asked for counts, whatever Markdown is around it', () => {
  for (const line of ['TASK-abc 1 done: did it', 'TASK-abc 1 Done: did it', '- TASK-abc 1 done: did it', '**TASK-abc 1 done:** did it', '**TASK-abc 1** done: did it', '`TASK-abc 1 done: did it`', '**TASK-abc 1 done: did it**', '1. TASK-abc 1 done: did it', '### TASK-abc 1 done: did it', '- [x] TASK-abc 1 done: did it', '✅ TASK-abc 1 done: did it'])
    assert.equal(reported(start(task()), line).steps[0].note, 'did it', line);
  for (const line of ['TASK-abc 1 done: passed `npm test`', '* TASK-abc 1 done: passed `npm test`', '**TASK-abc 1 done:** passed `npm test`', '`TASK-abc 1 done:` passed `npm test`'])
    assert.equal(reported(start(task()), line).steps[0].note, 'passed `npm test`', line);
});

test('a report in any other words, or with a mark that says otherwise, leaves the step as it was', () => {
  const t = start(task());
  for (const line of ['TASK-abc 1 ⚠️ blocked', 'TASK-abc 1 ⚠️ done: half of it', 'TASK-abc 1 ☐ tests', 'TASK-abc 1 ❌ build broke', 'TASK-abc 1 blocked: no npm', 'TASK-abc 1 not done: no npm', 'TASK-abc 1 did it', 'TASK-abc 1: did it', 'TASK-abc 1 done', 'TASK-abc 1 done:', '**TASK-abc 1 done:**', 'TASK-abc 1 done with errors: 3',
    '⚠️ TASK-abc 1 done: half of it', '☐ TASK-abc 1 done: tests', '- [ ] TASK-abc 1 done: tests', '❌ TASK-abc 1 done: tests', '[-] TASK-abc 1 done: tests', 'TASK-abcd 1 done: did it', 'TASK-abc 12 done: did it', 'see TASK-abc 1 done: did it', 'TASK-abcd 1 failed: no npm', 'TASK-abc 2 failed: no npm'])
    assert.equal(reported(t, line), t, line);
});

test('a step reported failed stays open, says why and waits on you', () => {
  for (const line of ['TASK-abc 1 failed: no npm', '- **TASK-abc 1 failed:** no npm', '❌ TASK-abc 1 failed: no npm', '- [ ] TASK-abc 1 failed: no npm']) {
    const t = reported(sent(), line);
    assert.equal(t.steps[0].failed, 'no npm', line);
    assert.equal(t.steps[0].done, undefined, line);
    assert.equal(heldUp(t, thread('running', 0), NOW), 'Its thread reported this step failed', line);
    // Read again, it's the same task: nothing to save.
    assert.equal(reported(t, line), t, line);
  }
  assert.equal(reported(sent(), 'TASK-abc 1 failed').steps[0].failed, 'No reason given');
});

test('a plan with no check by you never reaches Done on failures', () => {
  const t = start(task(template(false)));
  for (const text of ['TASK-abc 1 failed: no npm\nTASK-abc 2 failed: no npm', 'TASK-abc 1 ❌ build broke\nTASK-abc 2 ⚠️ blocked', 'TASK-abc 1 failed: no npm\nTASK-abc 2 done: checked'])
    assert.equal(current(reported(t, text)), 0, text);
  const half = reported(t, 'TASK-abc 1 done: built\nTASK-abc 2 failed: 3 tests fail');
  assert.equal(lane(half), 'review');
  assert.equal(half.steps[1].failed, '3 tests fail');
});

test('the last word on a step counts: a failure put right completes it, and a report taken back does not', () => {
  const failed = reported(start(task()), 'TASK-abc 1 failed: no npm');
  for (const t of [reported(failed, 'TASK-abc 1 done: built'), reported(start(task()), 'TASK-abc 1 failed: no npm\nTASK-abc 1 done: built')]) {
    assert.equal(t.steps[0].note, 'built');
    assert.equal(t.steps[0].failed, undefined);
  }
  assert.equal(current(reported(start(task()), 'TASK-abc 1 done: built\nTASK-abc 2 done: checked\nTASK-abc 1 failed: it broke')), 0);
  assert.equal(markDone(failed).steps[0].failed, undefined);
});

test('the turn is told the exact lines that count, and they do', () => {
  const lines = assignment(task(), 'abc').prompt.split('\n');
  assert.ok(lines.includes('TASK-abc <step number> done: <short result>'));
  assert.ok(lines.includes('TASK-abc <step number> failed: <why>'));
  // Quoted back unfilled, they're no report.
  const t = start(task());
  assert.equal(reported(t, lines.join('\n')), t);
  const filled = (word) => lines.find(l => l.includes(` ${word}: <`)).replace('<step number>', '1');
  assert.equal(reported(t, filled('done')).steps[0].done, true);
  assert.equal(reported(t, filled('failed')).steps[0].failed, '<why>');
});

test('a step you mark done leaves the rest of its turn able to report', () => {
  const next = markDone(start(task()));
  assert.equal(reported(next, 'TASK-abc 1 done: built\nTASK-abc 2 done: checked').steps[1].note, 'checked');
  assert.equal(markDone(next).run, undefined);
});

test('a thread cut off mid-turn waits on you, unless its machine is only away', () => {
  const said = 'Its thread was cut off with this step open';
  assert.equal(heldUp(sent(), thread('disconnected'), NOW, IN), said);
  assert.equal(heldUp({ ...sent(), run: undefined }, thread('disconnected'), NOW, IN), said);
  assert.equal(heldUp(sent(), thread('disconnected'), NOW, { ...IN, reached: false }), null);
  assert.equal(heldUp(sent(5_000), thread('disconnected'), NOW, IN), null);
});

test('a task changed since you saw it is not written over, and a board that cannot be read throws', () => {
  const t = task();
  const board = changed(parseBoard(null), undefined, t, false);
  assert.deepEqual(parseBoard(JSON.stringify(board)), { tasks: [t], verify: { p: false } });
  const done = complete(t);
  const later = changed(board, t, done);
  assert.deepEqual(later.tasks, [done]);
  assert.throws(() => changed(later, t, { ...t, title: 'Mine' }), /changed/);
  assert.throws(() => changed(later, t), /changed/);
  assert.deepEqual(changed(later, done).tasks, []);
  for (const raw of ['{', '[]', '{"tasks":[{"title":"x","steps":[]}],"verify":{}}']) assert.throws(() => parseBoard(raw));
});

test("with its machine away, a thread is not called stopped or never started on what was last known", () => {
  const away = { ...IN, reached: false };
  const linked = { ...sent(), run: undefined };
  for (const status of ['fresh', 'finished', 'terminated', 'disconnected']) {
    assert.equal(heldUp(sent(3_600_000), thread(status, 86_400_000), NOW, away), null, status);
    assert.equal(heldUp(linked, thread(status, 86_400_000), NOW, away), null, status);
    assert.ok(heldUp(linked, thread(status, 86_400_000), NOW, IN), status);
    assert.ok(heldUp(sent(3_600_000), thread(status, 86_400_000), NOW, IN), status);
  }
});
