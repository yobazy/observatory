// S178: a Claude thread stopped at its plan's usage limit has its CLI's menu
// over its input box. What's sent to it is held, said to be, and goes once its
// machine has closed that menu. Played through the app's own runners
// (support/leadApp.mjs); the machine's answers are stand-ins for limit_open.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settled, start, until } from './support/leadApp.mjs';

const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
/** As nebula has it at a limit: nothing tells it the turn is over. */
const fixer = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, recent_prompts: [], ...over } });
const typed = (app) => app.went('send_input').filter((a) => a.session.Agent === 'a1').map((a) => a.data);
const queued = (app) => (app.m.getState().queue.a1 ?? []).map((q) => q.text);
const STOPPED = Date.now();
const FULL = { state: 'full', until: null };
/** The menu up, and closed by the first message let in. */
const room = () => {
  let up = true;
  return ({ look }) => {
    if (!up) return { state: 'none' };
    if (look) return FULL;
    up = false;
    return { state: 'open' };
  };
};
const health = (limit) => ({ agent: 'a1', context: null, compactions: [], continue: null, limit: limit && { at: STOPPED, text: "You've hit your weekly limit", full: true, until: null, menu: true, odd: null, ...limit }, noCompact: false, noContinue: false });
/** What its machine says of a1, heard: the app gathers these for 100 ms. */
const hear = async (a, limit) => {
  a.m.hear(health(limit));
  await new Promise((r) => setTimeout(r, 150));
};
const app = (limitMenu, over = {}) => start({ queue: true, worktrees: FIX, agents: fixer(over), dispatch: false }).then((a) => Object.assign(a, { limitMenu }));

test("a lead's nudge to a thread at its limit is held, and the lead is told so and why at once, not that it was nudged", async () => {
  const a = await app(() => FULL);
  a.says('NUDGE a1: add the test');
  await a.rests();
  await a.later(1_000);
  assert.equal(a.did().length, 1);
  assert.match(a.did()[0], /^\[observatory\] held your nudge to a1, not sent: its plan's usage limit is used up\. Don't send it again/);
  assert.match(a.toLead(), /held your nudge to a1/);
  assert.doesNotMatch(a.toLead(), /nudged a1/);
  assert.deepEqual([queued(a), typed(a)], [['add the test'], []]);
});

test('one whose menu only the user can answer says that', async () => {
  const a = await app(() => ({ state: 'odd', why: 'another choice is marked' }));
  a.says('NUDGE a1: add the test');
  await a.rests();
  await a.later(1_000);
  assert.match(a.did()[0], /needs the user: another choice is marked/);
  assert.deepEqual(typed(a), []);
});

test('with room, the menu is closed and the message goes, once', async () => {
  const a = await app(room());
  a.says('NUDGE a1: add the test');
  await a.rests();
  await until(() => a.did().length);
  assert.deepEqual(a.did(), ['[observatory] nudged a1']);
  assert.deepEqual([typed(a), queued(a)], [['add the test', '\r'], []]);
});

test('it shows as stopped at a usage limit, and what was held goes by itself once there is room', async () => {
  const a = await app(() => FULL);
  await hear(a, {});
  await a.later(5_000);
  const status = () => a.m.getState().agents.a1.status;
  assert.deepEqual([status(), !!a.m.getState().limits.a1], ['needs_feedback', true]);
  assert.equal(await a.m.enqueue(a.m.getState().agents.a1, 'go on please', { stay: true }), 'queued');
  await a.later(30_000);
  await a.later(5_000);
  assert.deepEqual([typed(a), queued(a)], [[], ['go on please']]);
  // Its machine reads the plan as having room again.
  a.limitMenu = room();
  await hear(a, { full: false });
  await a.later(5_000);
  await a.later(5_000);
  await until(() => typed(a).length > 1);
  await settled();
  assert.deepEqual([typed(a), queued(a)], [['go on please', '\r'], []]);
  assert.deepEqual([status(), a.m.getState().limits.a1], ['running', undefined]);
  // Its machine says the old stop a few seconds longer.
  await a.later(5_000);
  assert.equal(status(), 'running');
});

test('a thread set to work again since isn’t shown as stopped at the old limit', async () => {
  const a = await app(() => ({ state: 'none' }), { status_changed_at: Date.now() + 60_000 });
  await hear(a, {});
  await a.later(5_000);
  assert.equal(a.m.getState().agents.a1.status, 'running');
});

test('a message straight to its terminal types nothing at the menu, and no Enter when it comes up under one', async () => {
  const a = await app(() => FULL);
  await assert.rejects(a.m.followUp(a.m.getState().agents.a1, '3 more things', { select: false }), /stopped at a usage limit/);
  assert.deepEqual(typed(a), []);
  a.limitMenu = ({ look }) => (look ? FULL : { state: 'none' });
  await assert.rejects(a.m.followUp(a.m.getState().agents.a1, '3 more things', { select: false }), /reached its usage limit/);
  assert.deepEqual(typed(a), ['3 more things']);
  await settled();
});

test("with the menu closed by hand and the plan still full, a lead's nudge is held and what you write goes", async () => {
  const a = await app(() => ({ state: 'none' }));
  await hear(a, { menu: false });
  await a.later(5_000);
  a.says('NUDGE a1: add the test');
  await a.rests();
  await until(() => a.did().length);
  assert.match(a.did()[0], /held your nudge to a1, not sent/);
  assert.deepEqual([typed(a), queued(a)], [[], ['add the test']]);
  await a.m.followUp(a.m.getState().agents.a1, '/model opus', { select: false });
  assert.deepEqual(typed(a), ['/model opus', '\r']);
  // Room again: the nudge goes by itself, once.
  await hear(a, { menu: false, full: false });
  await a.later(5_000);
  await a.later(70_000);
  await a.later(5_000);
  assert.deepEqual([typed(a).filter((t) => t === 'add the test').length, queued(a)], [1, []]);
});

test('a hold that is over is not given as the reason for a later message that waits', async () => {
  const a = await app(() => FULL);
  await hear(a, {});
  await a.later(5_000);
  await a.m.enqueue(a.m.getState().agents.a1, 'go on please', { stay: true });
  assert.match(a.m.limitHeld('a1'), /used up/);
  // Its machine brought it on: it's at work, with no limit.
  a.limitMenu = () => ({ state: 'none' });
  await hear(a, null);
  assert.equal(a.m.limitHeld('a1'), null);
});

test("a screen that can't be read gets no Enter", async () => {
  const a = await app(({ look }) => (look ? { state: 'odd', why: "its screen can't be read" } : { state: 'none' }));
  await assert.rejects(a.m.followUp(a.m.getState().agents.a1, '3 more', { select: false }));
  assert.deepEqual(typed(a), ['3 more']);
});

test("your own message doesn't wait behind a lead's that's held for room", async () => {
  const a = await app(() => ({ state: 'none' }));
  await hear(a, { menu: false });
  await a.later(5_000);
  await a.m.enqueue(a.m.getState().agents.a1, 'add the test', { stay: true, room: true });
  assert.deepEqual([typed(a), queued(a)], [[], ['add the test']]);
  assert.equal(await a.m.enqueue(a.m.getState().agents.a1, 'try a smaller model', { stay: true }), 'sent');
  assert.deepEqual([typed(a), queued(a)], [['try a smaller model', '\r'], ['add the test']]);
});

test("a machine that can't be asked, with a screen that can't be read either, gets nothing typed", async () => {
  const a = await app(() => { throw new Error('open_limit_menu is not available on the web yet.'); });
  const sent = assert.rejects(a.m.followUp(a.m.getState().agents.a1, 'go on', { select: false }), /can't be read/);
  await settled();
  await a.later(60_000);
  await sent;
  assert.deepEqual(typed(a), []);
});

test("what you wrote while the menu was up goes once you close it, though a lead's is first and still waits for room", async () => {
  const a = await app(() => FULL);
  await hear(a, {});
  await a.later(5_000);
  await a.m.enqueue(a.m.getState().agents.a1, 'add the test', { stay: true, room: true });
  await a.m.enqueue(a.m.getState().agents.a1, 'try a smaller model', { stay: true });
  assert.deepEqual([typed(a), queued(a)], [[], ['add the test', 'try a smaller model']]);
  a.limitMenu = () => ({ state: 'none' });
  await hear(a, { menu: false });
  for (let i = 0; i < 4; i++) await a.later(70_000), await a.later(5_000);
  assert.deepEqual([typed(a), queued(a)], [['try a smaller model', '\r'], ['add the test']]);
});
