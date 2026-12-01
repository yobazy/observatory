import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stateLine,
  subagentClock,
  subagentOf,
  subagentState,
  subagentsRunning,
  tokensLine,
  turnStart,
  waitingFrom,
} from '../src/nebula/subagents.ts';

const T0 = Date.UTC(2026, 9, 14, 1, 0, 5);
const RUNNING = { running: true, thisTurn: true };
const IDLE = { running: false, thisTurn: false };
const call = (over = {}, agent = {}) => ({
  tool: 'Agent',
  target: 'Find every slug builder',
  ok: null,
  id: 'toolu_s1',
  startMs: T0,
  agent: { kind: 'Explore', ...agent },
  ...over,
});

test('only a call that sends a subagent off is one', () => {
  assert.equal(subagentOf({ tool: 'Read', target: '/a', ok: true }, RUNNING), null);
  assert.equal(subagentOf({ tool: 'TaskCreate', target: 'A', ok: true }, RUNNING), null, 'a plan step is not');
  assert.equal(subagentOf({ tool: 'Task', target: 'x', ok: true }, RUNNING).about, 'x', 'older Claude Code calls it Task');
  assert.equal(subagentOf({ tool: 'Agent', target: ' ', ok: true }, RUNNING).about, 'Subagent');
});

test('a row says how it is going', () => {
  assert.equal(subagentState(call(), RUNNING), 'running');
  assert.equal(subagentState(call(), { running: true, thisTurn: false }), 'stopped', 'from a turn that was stopped');
  assert.equal(subagentState(call(), IDLE), 'stopped', 'its thread stopped without word back');
  assert.equal(subagentState(call({ ok: true }), IDLE), 'done');
  assert.equal(subagentState(call({ ok: false }), RUNNING), 'failed');
  assert.equal(subagentState(call({ ok: false }, { ended: 'interrupted' }), RUNNING), 'stopped', 'you stopped it');
  const away = (ended) => call({ ok: true }, { background: true, ...(ended ? { ended } : {}) });
  assert.equal(subagentState(away(), { running: true, thisTurn: false }), 'running', 'out in the background past its turn');
  assert.equal(subagentState(away(), IDLE), 'stopped');
  assert.equal(subagentState(away('completed'), IDLE), 'done');
  assert.equal(subagentState(away('failed'), RUNNING), 'failed');
  assert.equal(subagentState(away('killed'), RUNNING), 'stopped');
  assert.equal(stateLine(subagentOf(away(), RUNNING)), 'Running in the background');
  assert.equal(stateLine(subagentOf(call(), RUNNING)), 'Running');
  assert.equal(stateLine(subagentOf(away('completed'), RUNNING)), 'Done');
});

test('a subagent keeps running while its thread runs or waits on you, and stops otherwise', () => {
  const said = {
    running: true,
    needs_feedback: true,
    fresh: false,
    finished: false,
    terminated: false,
    disconnected: false,
  };
  const waitedOn = call();
  const away = call({ ok: true, endMs: T0 + 300 }, { background: true });
  for (const [status, runs] of Object.entries(said)) {
    assert.equal(subagentsRunning(status), runs, status);
    const live = { running: subagentsRunning(status), thisTurn: true };
    const want = runs ? 'running' : 'stopped';
    assert.equal(subagentState(waitedOn, live), want, `one it waits on, thread ${status}`);
    assert.equal(subagentState(away, live), want, `one in the background, thread ${status}`);
    const clockAt = subagentClock(subagentOf(away, live), T0 + 30_000);
    assert.equal(clockAt, runs ? '30s' : null, `its clock, thread ${status}`);
  }
  // Word back still wins, whatever the thread is doing.
  const live = { running: subagentsRunning('needs_feedback'), thisTurn: true };
  assert.equal(subagentState(call({ ok: true }), live), 'done');
  assert.equal(subagentState(call({ ok: true }, { background: true, ended: 'completed' }), live), 'done');
});

test('a row carries what the log says of it', () => {
  const sub = subagentOf(call({ ok: true, endMs: T0 + 64_000 }, { id: 'af00a1', tokens: 18_250, ms: 63_500 }), IDLE);
  assert.deepEqual(sub, {
    about: 'Find every slug builder',
    state: 'done',
    background: false,
    call: 'toolu_s1',
    agentId: 'af00a1',
    kind: 'Explore',
    tokens: 18_250,
    startMs: T0,
    endMs: T0 + 64_000,
    ms: 63_500,
  });
  const bare = subagentOf({ tool: 'Agent', target: 'x', ok: null }, RUNNING);
  assert.deepEqual(bare, { about: 'x', state: 'running', background: false });
});

test('the clock ticks while it runs and stops when it ends', () => {
  const running = subagentOf(call(), RUNNING);
  assert.equal(subagentClock(running, T0 + 4_200), '4s');
  assert.equal(subagentClock(running, T0 + 64_000), '1m 4s');
  assert.equal(subagentClock(running, T0 - 5_000), '0s', 'a clock a little behind never goes negative');
  const done = subagentOf(call({ ok: true, endMs: T0 + 9_000 }), IDLE);
  assert.equal(subagentClock(done, T0 + 999_000), '9s', 'stopped at its end, whatever the time now');
  assert.equal(subagentClock(subagentOf(call({ ok: true, endMs: T0 + 9_000 }, { ms: 61_000 }), IDLE), 0), '1m 1s', "the CLI's own count wins");
  assert.equal(subagentClock(subagentOf(call({ startMs: undefined }), RUNNING), T0), null, 'no start, no clock');
  // In the background its call came back at once: that isn't when it ended.
  const away = subagentOf(call({ ok: true, endMs: T0 + 300 }, { background: true }), RUNNING);
  assert.equal(away.endMs, undefined);
  assert.equal(subagentClock(away, T0 + 30_000), '30s');
  const back = subagentOf(call({ ok: true, endMs: T0 + 42_000 }, { background: true, ended: 'completed' }), RUNNING);
  assert.equal(subagentClock(back, T0 + 99_000), '42s');
});

test('tokens read short', () => {
  assert.equal(tokensLine(1), '1 token');
  assert.equal(tokensLine(950), '950 tokens');
  assert.equal(tokensLine(18_250), '18.3k tokens');
  assert.equal(tokensLine(32_000), '32k tokens');
  assert.equal(tokensLine(1_250_000), '1.3M tokens');
});

test('the thread is read again from a subagent still out in the background', () => {
  const e = (n, steps = []) => ({ n, kind: 'steps', text: '', at: 0, steps });
  const away = (over = {}) => call({ ok: true }, { background: true, ...over });
  assert.equal(waitingFrom([e(0), e(1, [call({ ok: true })]), e(2)]), null, 'one it waited on came back with its call');
  assert.equal(waitingFrom([e(0), e(1, [away()]), e(2, [away()]), e(3)]), 1, 'the first one out');
  assert.equal(waitingFrom([e(1, [away({ ended: 'completed' })]), e(2, [away()])]), 2);
  assert.equal(waitingFrom([e(1, [{ ...away(), ok: false }])]), null, 'its launch failed');
});

test('a turn starts at your message or a stop', () => {
  const e = (n, kind) => ({ n, kind, text: '', at: 0, steps: [] });
  assert.equal(turnStart([e(0, 'you'), e(1, 'steps'), e(2, 'claude')]), 0);
  assert.equal(turnStart([e(0, 'you'), e(1, 'steps'), e(2, 'stopped'), e(3, 'steps')]), 2);
  assert.equal(turnStart([e(4, 'steps')]), -1);
});
