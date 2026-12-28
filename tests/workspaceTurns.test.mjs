// A workspace's plan as a bigger task (S207): whose step it is, the turn sent
// for an agent's steps, and what its reports tick.
import test from 'node:test';
import assert from 'node:assert/strict';
import { goalSaid, setActive, stepAdded, stepDone, stepGone, stepMoved, stepOwned, stepSaid, workspacesIn } from '../src/nebula/workspaces.ts';
import { changesAsked, jobFor, laterWord, letBe, nextLine, sent, stepAnswered, tookReports, turnOf } from '../src/nebula/workspacePlan.ts';

const step = (id, owner, more = {}) => ({ id, text: `Do ${id}`, ...(owner && { owner }), ...more });
const ws = (plan, more = {}) => ({ id: 'w', name: 'Checkout', machine: null, repo: '/r/shop', threads: [], plan, at: 1, ...more });
/** Two done, then two of the agent's, and yours to sign off. */
const cart = () => ws([step('a', 'work', { done: true, note: 'Two updates raced' }), step('b', 'decide', { done: true, note: '30 seconds' }), step('c', 'work'), step('d', 'check'), step('e', 'verify')], { goal: 'nobody loses their cart' });
const out = () => sent([cart()], 'w', jobFor(cart(), 'tok'), 't1', 5);
const plan = (list) => list[0].plan;

test("a job is the agent's steps up to your next one, with the goal and what came of those before", () => {
  const { prompt, run } = jobFor(cart(), 'tok');
  assert.deepEqual(run, { token: 'tok', from: 2, ids: ['c', 'd'] });
  assert.equal(
    prompt.split('\n').slice(0, 6).join('\n'),
    'Task: Checkout. The goal: nobody loses their cart\nCompleted: Do a — Two updates raced\nCompleted: Do b — 30 seconds\nOnly do these steps, in order. Stop if blocked or you need a human decision.\n3. Do c\n4. Do d',
  );
  assert.throws(() => jobFor(ws([step('e')]), 'tok'), /No agent step is ready/);
  assert.throws(() => jobFor(out()[0], 'tok'), /No agent step is ready/);
});

test('a step ticked out of turn is not sent again', () => {
  assert.deepEqual(jobFor(ws([step('a', 'work'), step('b', 'work', { done: true }), step('c', 'work')]), 'tok').run.ids, ['a']);
});

test('a sent job puts its thread in the workspace and on its steps, out of any other', () => {
  const list = sent([cart(), { ...ws([]), id: 'x', threads: ['t1'] }], 'w', jobFor(cart(), 'tok'), 't1', 5);
  assert.deepEqual(list[0].threads, ['t1']);
  assert.deepEqual(list[1].threads, []);
  assert.deepEqual(list[0].run, { token: 'tok', from: 2, ids: ['c', 'd'], thread: 't1', at: 5 });
  assert.deepEqual(plan(list).map((s) => s.thread), [undefined, undefined, 't1', 't1', undefined]);
});

test('its reports tick its steps with what came of them, and never the one of yours after', () => {
  const one = tookReports(out(), 'w', 'TASK-tok 3 done: One update at a time', 6);
  assert.deepEqual(plan(one)[2], step('c', 'work', { thread: 't1', done: true, note: 'One update at a time' }));
  assert.equal(one[0].run.token, 'tok');
  const all = tookReports(one, 'w', 'TASK-tok 3 done: One update at a time\nTASK-tok 4 done: 12 pass\nTASK-tok 5 done: signed off', 7);
  assert.deepEqual(plan(all).map((s) => !!s.done), [true, true, true, true, false]);
  assert.equal(all[0].run, undefined);
});

test("another turn's report, or one with nothing new, changes nothing", () => {
  const list = out();
  assert.equal(tookReports(list, 'w', 'TASK-old 3 done: x', 6), list);
  assert.equal(tookReports(list, 'w', 'Step 3 is done', 6), list);
  assert.equal(tookReports([cart()], 'w', 'TASK-tok 3 done: x', 6)[0].plan[2].done, undefined);
});

test('a step reported failed stays open and says why, until a later report has it done', () => {
  const failed = tookReports(out(), 'w', 'TASK-tok 3 failed: no test database', 6);
  assert.equal(plan(failed)[2].failed, 'no test database');
  assert.equal(plan(failed)[2].done, undefined);
  assert.deepEqual(plan(tookReports(failed, 'w', 'TASK-tok 3 failed: no test database\nTASK-tok 3 done: found one', 7))[2], step('c', 'work', { thread: 't1', done: true, note: 'found one' }));
});

test('a report goes by the numbers it was sent with, though steps before it have gone', () => {
  const list = stepGone(out(), 'w', 'a', 6);
  assert.deepEqual(plan(tookReports(list, 'w', 'TASK-tok 3 done: ok', 7)).map((s) => [s.id, !!s.done]), [['b', true], ['c', true], ['d', false], ['e', false]]);
});

test('a report waits while a step of yours before it is open again', () => {
  const list = stepDone(out(), 'w', 'b', false, 6);
  assert.equal(tookReports(list, 'w', 'TASK-tok 3 done: ok', 7), list);
  assert.equal(plan(tookReports(stepDone(list, 'w', 'b', true, 8), 'w', 'TASK-tok 3 done: ok', 9))[2].done, true);
});

test('a step a thread is on stays as it is until you stop following the turn', () => {
  const list = out();
  for (const same of [stepGone(list, 'w', 'c', 6), stepMoved(list, 'w', 'e', -1, 6), stepSaid(list, 'w', 'c', 'Other', 6), stepOwned(list, 'w', 'd', 'do', 6)]) assert.deepEqual(plan(same), plan(list));
  const free = letBe(list, 'w', 6);
  assert.equal(free[0].run, undefined);
  assert.deepEqual(plan(free), plan([cart()]));
  assert.deepEqual(plan(stepMoved(free, 'w', 'e', -1, 7)).map((s) => s.id), ['a', 'b', 'c', 'e', 'd']);
});

test('ticking the last of its steps yourself ends the turn', () => {
  const list = stepDone(out(), 'w', 'c', true, 6);
  assert.equal(list[0].run.token, 'tok');
  assert.equal(stepDone(list, 'w', 'd', true, 7)[0].run, undefined);
});

test('your answer is kept on your step; asking for changes puts two steps before it', () => {
  const list = [ws([step('a', 'work', { done: true }), step('b', 'verify')])];
  assert.deepEqual(plan(stepAnswered(list, 'w', 'b', ' Works on  my phone ', 6))[1], step('b', 'verify', { done: true, note: 'Works on my phone' }));
  assert.equal(stepAnswered(list, 'w', 'a', 'x', 6), list);
  const more = plan(changesAsked(list, 'w', 'b', 'Make the button bigger', 36));
  assert.deepEqual(more.map(({ id, owner, text }) => [id, owner, text]), [
    ['a', 'work', 'Do a'],
    ['s10', 'work', 'Make the button bigger'],
    ['s10-1', 'check', 'Verify the revision and report results'],
    ['b', 'verify', 'Do b'],
  ]);
});

test("whose turn it is: yours, the agent's, or yours again when it's held up", () => {
  const word = (w, held = null, asks = false) => { const t = turnOf(w, held, asks); return [t.word, t.you]; };
  assert.deepEqual(word(ws([step('a', 'decide'), step('b', 'work')])), ['You: decide', true]);
  assert.deepEqual(word(cart()), ['Agent: ready to send', false]);
  assert.deepEqual(word(out()[0]), ['Agent: working', false]);
  assert.deepEqual(word(out()[0], 'Its thread is waiting on you', true), ['You: answer it', true]);
  assert.deepEqual(word(tookReports(out(), 'w', 'TASK-tok 3 failed: no', 6)[0], 'Its thread reported this step failed'), ['You: it failed', true]);
  assert.equal(turnOf(ws([step('a', 'work', { done: true })]), null, false), null);
  // Only linked to a thread, on the old task board: it's at work till that needs you.
  assert.deepEqual(word(ws([step('a', 'work', { thread: 't1' })])), ['Agent: working', false]);
  assert.deepEqual(cart().plan.map((s) => laterWord(cart(), s)), ['Agent', 'You', 'Agent', 'Agent, next', 'You, at the end']);
});

test("a list that's all yours only says what's next", () => {
  const w = ws([step('a')]);
  assert.deepEqual(nextLine(w, turnOf(w, null, false)), { who: 'Next', you: false, text: 'Do a' });
  const both = ws([step('a'), step('b', 'work')]);
  assert.deepEqual(nextLine(both, turnOf(both, null, false)), { who: 'Your turn', you: true, text: 'Do a' });
});

test('it goes in Active with its first step sent, and leaves when every step is done or you clear it', () => {
  const list = out();
  assert.equal(list[0].active, 5);
  // Sent again later, it keeps its place.
  const more = tookReports(list, 'w', 'TASK-tok 3 done: x\nTASK-tok 4 done: y', 6);
  assert.equal(more[0].active, 5);
  assert.equal('active' in stepAnswered(more, 'w', 'e', 'Good', 7)[0], false);
  assert.equal('active' in setActive(list, 'w', null)[0], false);
  // Marked by hand once it's all done, it stays until cleared.
  const done = setActive([ws([step('a', undefined, { done: true })])], 'w', 9);
  assert.equal(done[0].active, 9);
  assert.equal(stepAdded(done, 'w', 'More', 10)[0].active, 9);
  assert.equal(setActive(done, 'w', 12), done);
  assert.deepEqual(workspacesIn({ workspaces: done }), done);
});

test('a goal is said, reworded and taken away', () => {
  const list = goalSaid([ws([])], 'w', ' Nobody  waits ', 6);
  assert.equal(list[0].goal, 'Nobody waits');
  assert.equal('goal' in goalSaid(list, 'w', ' ', 7)[0], false);
});

test('a plan from before owners reads as it did, and a garbled turn or owner is left out', () => {
  const old = { id: 'w', name: 'Sale', machine: null, repo: '/r', threads: ['t'], plan: [{ id: 's', text: 'Ship', threads: ['t'] }, { id: 'u', text: 'Tell', done: true }], at: 1 };
  assert.deepEqual(workspacesIn({ workspaces: [old] }), [old]);
  const [whole] = out();
  assert.deepEqual(workspacesIn({ workspaces: [whole] }), [whole]);
  const bad = { ...whole, goal: 7, plan: [{ id: 'c', text: 'x', owner: 'toString', note: 4, thread: '' }], run: { ...whole.run, from: -1 } };
  assert.deepEqual(workspacesIn({ workspaces: [bad] }), [ws([{ id: 'c', text: 'x' }], { threads: ['t1'], at: whole.at, active: 5 })]);
  // Nothing of it is open any more.
  assert.equal(workspacesIn({ workspaces: [{ ...whole, plan: whole.plan.map((s) => ({ ...s, done: true })) }] })[0].run, undefined);
});
