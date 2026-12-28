// A thread whose subagents are still out past its turn stays awake, and its
// lead hears when its session closed on them. nebula gives such a thread up
// after 30 quiet minutes. Played as in leadOnPc.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settled, start } from './support/leadApp.mjs';
import { agentsOut, backToFinished, KEEP_MOST_MS, keepsNow, nebulaSince, noteOut, outIn, withAgentsOut } from '../src/nebula/agentsOut.ts';
import { heldAtPrompt } from '../src/nebula/transcript.ts';

const MIN = 60_000;
const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const row = (over = {}) => ({ id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, recent_prompts: [], ...over });
/** The app, with a1's log saying `log` of its last turn. */
async function app(log, over = {}, more = {}) {
  const it = { log };
  const machine = (cmd, args) => (cmd === 'thread_transcript' && args.session === 's1' ? it.log && { entries: [], dropped: 0, turnEndedAt: null, ...it.log } : undefined);
  const a = await start({ subagents: true, queue: true, worktrees: FIX, agents: { a1: row(over) }, machine, ...more });
  return Object.assign(a, { set: (next) => (it.log = next), nebula: (patch) => a.m.handle({ EntityUpserted: { entity: { Agent: row(patch) } } }) });
}
const of = (a, what) => a.asked(what).filter((x) => x.session.Agent === 'a1').length;
const status = (a) => a.m.getState().agents.a1.status;
const passes = async (a, n, ms = 10_000) => {
  for (let i = 0; i < n; i++) await a.later(ms);
};

test('a thread whose subagent waits on a prompt is kept awake past the half hour nebula gives it, then let go', async () => {
  const a = await app({ agentsOut: 1, turnEndedAt: Date.now() });
  await passes(a, 4);
  assert.equal(of(a, 'Attach'), 0, 'nebula still holds it');
  await passes(a, 5, 5 * MIN);
  assert.equal(of(a, 'Attach'), 1);
  // nebula gives up on it.
  a.nebula({ status: 'finished', status_changed_at: Date.now() });
  await passes(a, 2);
  assert.equal(status(a), 'running');
  assert.deepEqual([of(a, 'Attach'), of(a, 'Detach')], [1, 0]);
  a.nebula({ status: 'running', status_changed_at: Date.now() });
  a.set({ turnEndedAt: Date.now() + 1 });
  await passes(a, 4);
  a.nebula({ status: 'finished', status_changed_at: Date.now() });
  await passes(a, 2);
  assert.deepEqual([status(a), of(a, 'Detach')], ['finished', 1]);
});

test('one nebula had given up on already when the app came is kept at once', async () => {
  const a = await app({ agentsOut: 1, turnEndedAt: Date.now() - 5 * MIN }, { status: 'finished', status_changed_at: Date.now() });
  await passes(a, 2);
  assert.deepEqual([status(a), of(a, 'Attach')], ['running', 1]);
});

test('a thread with nothing out is left alone, and one on another machine is not attached from here', async () => {
  const none = await app({ turnEndedAt: Date.now() - 40 * MIN }, { status: 'finished' });
  await passes(none, 4);
  assert.deepEqual([status(none), of(none, 'Attach')], ['finished', 0]);
  const far = await app({ agentsOut: 1, turnEndedAt: Date.now() - 40 * MIN }, { status: 'finished' }, { state: { machineOf: { a1: 'pc' } } });
  await passes(far, 4);
  assert.deepEqual([status(far), of(far, 'Attach')], ['running', 0]);
});

test("a finished thread with a prompt still up is kept awake until it's answered", async () => {
  const a = await app({ turnEndedAt: Date.now() }, { status: 'finished', status_changed_at: Date.now() });
  await passes(a, 2);
  assert.equal(of(a, 'Attach'), 0);
  a.m.setState({ asks: { a1: 'finished' } });
  await passes(a, 40);
  assert.deepEqual([of(a, 'Attach'), of(a, 'Detach')], [1, 0]);
  a.m.setState({ asks: {} });
  await passes(a, 1);
  assert.deepEqual([of(a, 'Attach'), of(a, 'Detach')], [1, 1]);
});

test('its session closed on them all the same: its lead is told once', async () => {
  const a = await app({ agentsOut: 2, turnEndedAt: Date.now() });
  await passes(a, 4);
  a.nebula({ status: 'disconnected', alive: false, status_changed_at: Date.now() });
  await passes(a, 8);
  await a.rests();
  await passes(a, 8);
  const lines = a.toLead().split(/\\n|\n/).filter((l) => /cut off:/.test(l));
  assert.equal(new Set(lines).size, 1);
  assert.match(lines[0], /cut off: Fix on fix \(agent a1\): its session closed while 2 subagents it sent off were still out/);
});

test('one that closed with them in, or was archived, is not told of', async () => {
  for (const patch of [{ alive: false, archived: true }, { alive: false, status: 'finished' }]) {
    const a = await app({ agentsOut: 1, turnEndedAt: Date.now() });
    await passes(a, 4);
    if (!patch.archived) a.set({ turnEndedAt: Date.now() });
    a.nebula(patch);
    await passes(a, 8);
    await settled();
    assert.doesNotMatch(a.toLead(), /cut off:/);
  }
});

test('its log unreadable as it closes: its lead is told once it can be read', async () => {
  const log = { agentsOut: 1, turnEndedAt: Date.now() };
  const a = await app(log);
  await passes(a, 4);
  a.set(null);
  a.nebula({ status: 'disconnected', alive: false, status_changed_at: Date.now() });
  await passes(a, 4);
  assert.doesNotMatch(a.toLead(), /cut off:/);
  a.set(log);
  await passes(a, 8);
  await a.rests();
  await passes(a, 4);
  assert.match(a.toLead(), /cut off:/);
});

test('let go once its subagents report in, after twelve hours without a readable log, and at once as it closes', async () => {
  const kept = async () => {
    const a = await app({ agentsOut: 1, turnEndedAt: Date.now() - 21 * MIN }, { status: 'finished' });
    await passes(a, 2);
    assert.deepEqual([status(a), of(a, 'Attach'), of(a, 'Detach')], ['running', 1, 0]);
    return a;
  };
  const back = await kept();
  // Restarted, or stopped at a limit: no turn has ended since.
  back.set({ turnEndedAt: null });
  await passes(back, 4);
  assert.deepEqual([status(back), of(back, 'Detach')], ['finished', 1]);
  const blind = await kept();
  blind.set(null);
  await passes(blind, 2, 6 * 60 * MIN);
  await passes(blind, 2);
  assert.deepEqual([status(blind), of(blind, 'Detach')], ['finished', 1]);
  const closed = await kept();
  closed.nebula({ status: 'finished', alive: false });
  await settled();
  assert.equal(of(closed, 'Detach'), 1);
});

test('an attach that failed holds nothing', async () => {
  let fails = true;
  const machine = (cmd, args) => {
    if (cmd === 'thread_transcript' && args.session === 's1') return { entries: [], dropped: 0, ...log };
    if (cmd === 'send' && args.request.Attach?.session.Agent === 'a1' && fails) {
      fails = false;
      throw new Error('not connected');
    }
  };
  let log = { agentsOut: 1, turnEndedAt: Date.now() - 21 * MIN };
  const a = await start({ subagents: true, queue: true, worktrees: FIX, agents: { a1: row({ status: 'finished' }) }, machine });
  await passes(a, 2);
  await passes(a, 4);
  assert.deepEqual([fails, of(a, 'Attach')], [false, 1], 'refused, then taken');
  const before = of(a, 'Detach');
  log = { turnEndedAt: Date.now() };
  await passes(a, 4);
  assert.equal(of(a, 'Detach'), before + 1);
});

test('closed while the app was: the next run says so', async () => {
  const a = await app({ agentsOut: 1, turnEndedAt: Date.now() });
  await passes(a, 4);
  a.dies();
  const b = await app({ agentsOut: 1, turnEndedAt: Date.now() }, { alive: false, status: 'disconnected' }, { storage: a.storage });
  await passes(b, 8);
  assert.match(b.toLead(), /cut off: Fix on fix/);
});

test('which are out, and how such a thread shows', () => {
  const now = 100 * MIN;
  assert.equal(outIn({ agentsOut: 1, turnEndedAt: null }, now), null);
  assert.equal(outIn({ turnEndedAt: now }, now), null);
  assert.equal(outIn({ agentsOut: 1, turnEndedAt: now }, now + KEEP_MOST_MS), null);
  const out = outIn({ agentsOut: 1, turnEndedAt: now }, now);
  noteOut('a1', out);
  assert.deepEqual(agentsOut().a1, { n: 1, ended: now });
  assert.deepEqual([keepsNow('a1', out, now + MIN), keepsNow('a1', out, now + 21 * MIN)], [false, true]);
  const shown = withAgentsOut(row({ status: 'finished', status_changed_at: now + 30 * MIN }));
  assert.equal(shown.status, 'running');
  assert.equal(nebulaSince(shown), now + 30 * MIN, 'what a thread window matches it by');
  assert.ok(heldAtPrompt(shown, now), 'a message still goes straight in');
  assert.equal(keepsNow('a1', out, now + MIN), true);
  assert.equal(backToFinished(shown).status_changed_at, now + 30 * MIN);
  assert.equal(withAgentsOut(row({ status: 'finished', alive: false })).status, 'finished');
  assert.equal(withAgentsOut(row({ status: 'needs_feedback' })).status, 'needs_feedback');
});
