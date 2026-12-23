// What a lead starts, waits for and leaves to the Mac, when its machine's
// server acts for it (leadStarts.ts, leadLater.ts): each task started once
// and told of once, an ARCHIVE held over a restart, a RELEASE left for the
// app. Played as in leadOnPc.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pcServe, settled, start, until } from './support/leadApp.mjs';

const GONE = 56_000;
const typed = (...copies) => copies.flatMap((x) => [...x.went('send_input').map((a) => a.data), ...Object.values(x.m.getState().queue).flatMap((q) => q.map((i) => i.text))]).join('\n');
const count = (text, part) => text.split(part).length - 1;

/** One nebula for every copy: worktrees and threads it's asked for, there for
 *  all to see. `hold` keeps CreateAgent from being answered. */
function nebula() {
  const n = { copies: [], made: [], hold: false };
  n.daemon = (what) => {
    if (what === 'CreateWorktree') {
      const id = `w${10 + n.made.length}`;
      const branch = n.copies.flatMap((c) => c.asked('CreateWorktree')).at(-1).branch;
      n.show({ worktrees: { [id]: { id, project_id: 'p', path: `/r-wt/${branch}`, branch, is_main: false } } });
      return { Worktree: id };
    }
    if (what === 'CreateAgent') {
      const a = n.copies.flatMap((c) => c.asked('CreateAgent')).at(-1);
      const id = `t${n.made.length + 1}`;
      n.made.push(a.starting_prompt);
      n.show({ agents: { [id]: { id, name: 'Task', worktree_id: a.worktree, kind: 'claude', session_id: `s-${id}`, status: 'running', status_changed_at: Date.now(), archived: false, alive: true, unseen: false } } });
      return n.hold ? new Error('cut off') : { Agent: id };
    }
    return null;
  };
  n.show = ({ worktrees = {}, agents = {} }) => {
    for (const c of n.copies) c.m.setState((s) => ({ worktrees: { ...s.worktrees, ...worktrees }, agents: { ...s.agents, ...agents } }));
  };
  return n;
}
async function copy(n, over) {
  const c = await start({ daemon: n.daemon, dispatch: true, ...over });
  n.copies.push(c);
  return c;
}
const again = async (n, pc, over = {}) => {
  const s = pc.m.getState();
  const { L, ...agents } = s.agents;
  const next = await copy(n, { beside: pc, hand: true, storage: pc.storage, worktrees: s.worktrees, agents, ...over });
  next.put('L', { status: L.status, status_changed_at: L.status_changed_at });
  await settled();
  return next;
};
const passes = async (c, times = 6) => {
  for (let i = 0; i < times; i++) await c.later(5_000);
};

test('the server starts a task, hears how it finished, and tells the lead, with the app closed', async () => {
  const n = nebula();
  const reply = { kind: 'claude', text: 'All good.\nDONE done: fixed the cart | evidence: 12 tests pass | blockers: none', at: 0 };
  const turns = () => [{ n: 0, kind: 'you', text: 'Fix the cart.', at: 1 }, { ...reply, n: 1, at: Math.floor(Date.now() / 1000) }];
  const mac = await copy(n, { serve: pcServe(), turns });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map(), turns });
  mac.dies();
  await pc.later(GONE);
  pc.says('START fix-cart: Fix the cart.');
  await pc.rests();
  await passes(pc);
  assert.equal(n.made.length, 1);
  assert.match(n.made[0], /Fix the cart\./);
  assert.match(pc.did().join(), /started fix-cart/);
  pc.put('t1', { status: 'finished', status_changed_at: Date.now() });
  await passes(pc);
  assert.equal(count(typed(pc), 'DONE done: '), 1);
  // Told once, by the run after a restart too.
  const next = await again(n, pc, { turns });
  pc.dies();
  await next.later(2 * GONE);
  await passes(next);
  assert.equal(count(typed(pc, next), 'DONE done: '), 1);
  assert.equal(n.made.length, 1);
});

const fullDispatch = () => ({ state: { prefs: { dispatchCap: 1 } }, agents: { a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false } }, worktrees: { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } } });

test('a task waiting in an app that is closed is started by the server, once, and the app opened again leaves it be', async () => {
  const n = nebula();
  const serve = pcServe({ on: false });
  // Its cap is full, so the task waits in the app's Dispatch.
  const full = fullDispatch();
  const mac = await copy(n, { serve, ...full });
  mac.says('START fix-cart: Fix the cart.');
  await mac.rests();
  await passes(mac, 2);
  assert.deepEqual([n.made.length, mac.m.leadActs().tasks.length], [0, 1]);
  mac.dies();
  serve.on = true;
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map(), ...full, agents: { a1: { ...full.agents.a1, status: 'finished' } } });
  await pc.rests();
  await pc.later(2 * GONE);
  await passes(pc);
  assert.equal(n.made.length, 1);
  const s = pc.m.getState();
  const { L: _, ...agents } = s.agents;
  const back = await copy(n, { beside: pc, storage: mac.storage, worktrees: s.worktrees, agents });
  await passes(back);
  await passes(pc);
  assert.deepEqual([n.made.length, back.m.allBatches().length], [1, 0]);
  assert.equal(count(typed(pc, back), 'taken off the Dispatch board'), 0);
});

test('a server that stops as it starts a task: found again, or said to be in doubt, and never started twice', async () => {
  const n = nebula();
  const mac = await copy(n, { serve: pcServe() });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
  mac.dies();
  await pc.later(GONE);
  let stuck;
  const daemon = n.daemon;
  n.daemon = daemon;
  const invoke = globalThis.leadAppInvoke;
  pc.refuse = (cmd, a) => cmd === 'send' && a.request?.CreateWorktree && (stuck = true) && pc.dies();
  pc.says('START fix-cart: Fix the cart.');
  await pc.rests();
  await passes(pc, 2);
  await until(() => stuck);
  assert.equal(globalThis.leadAppInvoke, invoke);
  const next = await again(n, pc);
  for (let i = 0; i < 30; i++) await next.later(60_000);
  assert.equal(n.made.length <= 1, true);
  const told = typed(next) + next.did().join();
  assert.ok(n.made.length === 1 ? /started fix-cart/.test(told) : /fix-cart/.test(told), told);
});

test('a START that could not be noted first is not done, and the lead hears', async () => {
  const n = nebula();
  const mac = await copy(n, { serve: pcServe() });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
  mac.dies();
  await pc.later(GONE);
  pc.says('START fix-cart: Fix the cart.\nNUDGE L2: hi');
  // The record is there, the limits' file isn't.
  pc.onRecord = (cmd, a) => {
    if (cmd === 'lead_record_write' && a.lead === 'L-acts' && a.record.tasks.length) throw new Error('disk full');
  };
  await pc.rests();
  await passes(pc);
  pc.onRecord = null;
  await passes(pc);
  assert.equal(n.made.length, 0);
  assert.match(typed(pc) + pc.did().join(), /refused START fix-cart: it couldn't be noted/);
});

const RESTED = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const rested = (at) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'finished', status_changed_at: at, archived: false, alive: true, unseen: false } });
const safe = (cmd) => (cmd === 'thread_turn' ? { number: 1, said: '✅ Safe to close', saidEnd: '✅ Safe to close', steps: [] } : []);

test('a held ARCHIVE is kept over a restart and done after its 30 minutes, unless you want the thread meanwhile', async () => {
  for (const wanted of [false, true]) {
    const n = nebula();
    const serve = pcServe();
    const at = Date.now();
    const mac = await copy(n, { serve, turns: safe, worktrees: RESTED, agents: rested(at) });
    const pc = await copy(n, { beside: mac, hand: true, storage: new Map(), turns: safe, worktrees: RESTED, agents: rested(at) });
    mac.dies();
    await pc.later(GONE);
    pc.says('ARCHIVE a1: it is merged');
    await pc.rests();
    await passes(pc, 1);
    assert.equal(pc.asked('ArchiveAgent').length, 0, pc.did().join());
    assert.match(pc.did().join(), /a1/);
    const next = await again(n, pc, { turns: safe });
    pc.dies();
    await next.later(2 * GONE);
    if (wanted) serve.holds = [{ agent: 'a1', why: 'pinned' }];
    for (let i = 0; i < 8; i++) await next.later(5 * 60_000);
    assert.equal(next.asked('ArchiveAgent').length, wanted ? 0 : 1);
  }
});

test('a RELEASE waits for the Mac, goes once it is open, and the lead hears both', async () => {
  const n = nebula();
  const mac = await copy(n, { serve: pcServe() });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
  mac.dies();
  await pc.later(GONE);
  pc.says('RELEASE v1-2: the cart works');
  await pc.rests();
  await passes(pc);
  assert.equal(n.made.length, 0);
  assert.match(pc.did().join(), /RELEASE v1-2 waits: releases are cut from the Mac/);
  // Hours later the Mac opens: once, though the server has the lead.
  await pc.later(3 * 3_600_000);
  const s = pc.m.getState();
  const { L: _, ...agents } = s.agents;
  const back = await copy(n, { beside: pc, storage: mac.storage, worktrees: s.worktrees, agents });
  // The lead is at work as it opens: it goes once that turn is over.
  await passes(back, 2);
  assert.equal(n.made.length, 0);
  await back.rests();
  await passes(back, 3);
  await passes(pc, 3);
  await passes(back, 3);
  assert.deepEqual([n.made.length, back.asked('CreateAgent').length, pc.asked('CreateAgent').length], [1, 1, 0]);
  assert.match(typed(pc, back) + pc.did().join(), /started v1-2/);
});

test('a RELEASE left for the Mac is refused there once you have said something to the lead since', async () => {
  const n = nebula();
  const mac = await copy(n, { serve: pcServe() });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
  mac.dies();
  await pc.later(GONE);
  pc.says('RELEASE v1-2: the cart works');
  await pc.rests();
  await passes(pc);
  pc.told('hold the release');
  pc.works();
  pc.says('Holding it.');
  await pc.rests();
  await passes(pc, 2);
  const back = await copy(n, { beside: pc, storage: mac.storage });
  back.put('L', { status: 'finished', status_changed_at: pc.time.t });
  await passes(back, 3);
  await passes(pc, 2);
  assert.equal(n.made.length, 0);
  assert.match(back.did().join() + pc.did().join(), /refused RELEASE v1-2/);
});

test('the server releases a cancelled START and tells the lead once across a restart', async () => {
  const n = nebula();
  const mac = await copy(n, { serve: pcServe(), ...fullDispatch() });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map(), ...fullDispatch() });
  mac.dies();
  await pc.later(GONE);
  pc.says('START fix-cart: Fix the cart.');
  await pc.rests();
  await passes(pc, 2);
  const [rec] = pc.m.leadActs().tasks;
  assert.equal(pc.m.startedTasks('p')[0].busy, true);
  assert.equal(await pc.m.cancelQueuedTask(rec.batchId, rec.taskId), true);
  pc.put('a1', { status: 'finished' });
  await passes(pc);
  assert.equal(pc.m.startedTasks('p')[0].busy, false);
  assert.equal(pc.m.leadActs().tasks[0].told, true);
  assert.equal(count(typed(pc), 'cancelled on the Dispatch board'), 1);
  const next = await again(n, pc);
  pc.dies();
  await next.later(2 * GONE);
  await passes(next);
  assert.equal(count(typed(pc, next), 'cancelled on the Dispatch board'), 1);
  assert.equal(n.made.length, 0);
});

test('closing the app immediately after Cancel leaves the server a report, never a launch', async () => {
  const n = nebula();
  const serve = pcServe({ on: false });
  const mac = await copy(n, { serve, ...fullDispatch() });
  mac.says('START fix-cart: Fix the cart.');
  await mac.rests();
  await passes(mac, 2);
  const [rec] = mac.m.leadActs().tasks;
  assert.equal(await mac.m.cancelQueuedTask(rec.batchId, rec.taskId), true);
  mac.dies();
  serve.on = true;
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
  await pc.rests();
  await pc.later(2 * GONE);
  await passes(pc);
  assert.equal(n.made.length, 0);
  assert.equal(pc.m.startedTasks('p')[0].label, 'cancelled');
  assert.equal(pc.m.startedTasks('p')[0].busy, false);
  assert.equal(count(typed(mac, pc), 'cancelled on the Dispatch board'), 1);
});
