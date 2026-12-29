import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { clearNotice, flash, getState, holdNotice } = await import('../src/nebula/store.ts');

// Its times run on a clock the tests move, so none hangs on how busy the machine is.
mock.timers.enable({ apis: ['setTimeout', 'Date'] });

const undo = { label: 'Undo', run: () => {} };

test("a plain notice doesn't wipe an Undo before it's due to go; a newer Undo does", () => {
  flash('Cleared 3 done tasks', 50, undo);
  flash('Approved the plan');
  assert.equal(getState().notice, 'Cleared 3 done tasks');
  assert.equal(getState().noticeAction, undo);

  const other = { label: 'Undo', run: () => {} };
  flash('Dismissed a batch of 5', 50, other);
  assert.equal(getState().notice, 'Dismissed a batch of 5');
  assert.equal(getState().noticeAction, other);
  clearNotice();
});

test('a plain notice held back by an Undo shows once the Undo has gone, the newest of them', () => {
  flash('Cleared 3 done tasks', 30, undo);
  flash("Couldn't approve: no session");
  flash("Dispatch couldn't start a task");
  assert.equal(getState().notice, 'Cleared 3 done tasks');
  mock.timers.tick(30);
  assert.equal(getState().notice, "Dispatch couldn't start a task");
  assert.equal(getState().noticeAction, null);
  clearNotice();
  assert.equal(getState().notice, null);
});

test('taking the Undo shows the held-back notice at once', () => {
  flash('Cleared 3 done tasks', 5000, undo);
  flash('Approved the plan');
  clearNotice();
  assert.equal(getState().notice, 'Approved the plan');
  clearNotice();
});

test('once the Undo has gone, a plain notice shows', () => {
  flash('Cleared 1 done task', 20, undo);
  mock.timers.tick(20);
  flash('Approved the plan', 20);
  assert.equal(getState().notice, 'Approved the plan');
  assert.equal(getState().noticeAction, null);
  mock.timers.tick(20);
});

test('a notice stays while the pointer rests on it, and goes its remaining time after', () => {
  flash('Added observatory', 3000);
  mock.timers.tick(1000);
  holdNotice(true);
  mock.timers.tick(10_000);
  assert.equal(getState().notice, 'Added observatory');
  holdNotice(false);
  mock.timers.tick(1999);
  assert.equal(getState().notice, 'Added observatory');
  mock.timers.tick(1);
  assert.equal(getState().notice, null);
});

test('a notice let go of near its end still gets a moment more to read', () => {
  flash('Added observatory', 3000);
  mock.timers.tick(2900);
  holdNotice(true);
  holdNotice(false);
  mock.timers.tick(999);
  assert.equal(getState().notice, 'Added observatory');
  mock.timers.tick(1);
  assert.equal(getState().notice, null);
});

test('an Undo under the pointer keeps a plain notice waiting past its time', () => {
  flash('Cleared 3 done tasks', 3000, undo);
  holdNotice(true);
  mock.timers.tick(5000);
  flash('Approved the plan');
  assert.equal(getState().notice, 'Cleared 3 done tasks');
  holdNotice(false);
  mock.timers.tick(3000);
  assert.equal(getState().notice, 'Approved the plan');
  clearNotice();
});
