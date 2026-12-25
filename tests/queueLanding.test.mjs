// A message a lead sent, or was sent, that its thread never took: put back,
// tried again, and said. Played as in leadOnPc.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settled, start } from './support/leadApp.mjs';
import { fateOf, startsTurn, Wakes } from '../src/nebula/queueLanding.ts';

const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const fixer = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'disconnected', status_changed_at: 50, archived: false, alive: false, unseen: false, ...over } });
const typed = (app, id) => app.went('send_input').filter((a) => a.session.Agent === id && a.data !== '\r').map((a) => a.data);
const entered = (app, id) => app.went('send_input').some((a) => a.session.Agent === id && a.data === '\r');
const wakes = (app, id) => app.asked('Attach').filter((a) => a.session.Agent === id).length;
const waiting = (app, id) => (app.m.getState().queue[id] ?? []).map((q) => q.text);
const line = (app, re) => app.toLead().split(/\\n|\n/).filter((l) => re.test(l));
const passes = async (app, n, ms = 5_000) => {
  for (let i = 0; i < n; i++) await app.later(ms);
};
/** Let the app go on until `what` is so. */
const when = async (app, what) => {
  for (let i = 0; i < 40 && !what(); i++) {
    await app.later(1_300);
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.ok(what(), `it never happened: ${what}`);
};
const queued = (...items) => new Map([['observatory.queue', JSON.stringify({ a1: items.map((text, i) => ({ id: `q${i}`, text, at: 1 + i })) })]]);

test('a nudge behind a message to a thread cut off: the lead hears it waits, and the thread is started', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer(), storage: queued('an earlier answer') });
  app.says('NUDGE a1: how is it going?');
  await app.rests();
  await settled();
  assert.doesNotMatch(app.did().join(), /nudged a1/);
  assert.match(app.did().join(), /held your nudge to a1, not sent: the thread is asleep with 1 earlier message waiting/);
  await when(app, () => wakes(app, 'a1') === 1);
  app.put('a1', { alive: true });
  await when(app, () => entered(app, 'a1'));
  await settled();
  assert.deepEqual(typed(app, 'a1'), ['an earlier answer']);
  app.put('a1', { status: 'running', status_changed_at: Date.now() + 1 });
  await passes(app, 1);
  app.put('a1', { status: 'finished', status_changed_at: Date.now() + 2 });
  await when(app, () => typed(app, 'a1').length === 2);
  assert.match(typed(app, 'a1').at(-1), /how is it going/);
  assert.deepEqual(waiting(app, 'a1'), []);
});

test('a thread that never starts: its lead is told so once, and it is tried again less and less', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer(), storage: queued('an earlier answer') });
  app.says('NUDGE a1: how is it going?');
  await app.rests();
  await when(app, () => wakes(app, 'a1') === 1);
  await app.later(21_000);
  await when(app, () => app.did().some((l) => /not taken/.test(l)));
  const said = () => app.did().filter((l) => /not taken/.test(l));
  assert.equal(said().length, 1);
  assert.match(said()[0], /not taken: your message to Fix \(agent a1\): Fix didn't start/);
  assert.equal(line(app, /not taken/).length, 1);
  await passes(app, 5);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(wakes(app, 'a1'), 1, 'not at once');
  await when(app, () => wakes(app, 'a1') === 2);
  await app.later(21_000);
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(said().length, 1);
  assert.equal(waiting(app, 'a1').length, 2);
});

test('a nudge typed into a thread that is up but starts no turn is said, not sent twice', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer({ alive: true, status: 'finished' }) });
  app.says('NUDGE a1: how is it going?');
  await app.rests();
  await passes(app, 15);
  assert.equal(typed(app, 'a1').length, 1);
  assert.match(app.did().join('\n'), /nudged a1[^]*not taken: .*no turn has started since/);
});

test('news typed into a lead as nebula puts it to sleep goes back in its queue, and in once it is up', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer({ alive: true, status: 'running' }) });
  // Hours at a permission prompt; news waits for the turn's end.
  await app.m.enqueue(app.m.getState().agents.L, '[observatory] CI failed on #586', { stay: true });
  assert.equal(waiting(app, 'L').length, 1);
  await app.rests();
  await when(app, () => entered(app, 'L'));
  await settled();
  assert.equal(typed(app, 'L').length, 1);
  assert.deepEqual(waiting(app, 'L'), []);
  app.put('L', { alive: false });
  await when(app, () => wakes(app, 'L') === 1);
  app.put('L', { alive: true });
  await when(app, () => typed(app, 'L').length === 2);
  assert.match(typed(app, 'L')[1], /CI failed on #586/);
  await settled();
  assert.deepEqual(waiting(app, 'L'), []);
});

test('a server that stops while waking a thread sends the message in its next run', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer() });
  void app.m.enqueue(app.m.getState().agents.a1, 'go on', { stay: true, from: 'L' }).catch(() => {});
  await settled();
  app.dies();
  const next = await start({ queue: true, worktrees: FIX, agents: fixer(), storage: app.storage });
  assert.deepEqual(waiting(next, 'a1'), ['go on']);
});

test('one taken is not sent again by the next run', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer({ alive: true, status: 'finished' }) });
  await app.m.enqueue(app.m.getState().agents.a1, 'go on', { stay: true });
  app.dies();
  const next = await start({ queue: true, worktrees: FIX, agents: fixer({ alive: false, status: 'finished', status_changed_at: 90 }), storage: app.storage });
  await passes(next, 3);
  assert.deepEqual([waiting(next, 'a1'), wakes(next, 'a1')], [[], 0]);
});

test('a thread that closes on every message is given up on after three, and its lead told', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer({ alive: true, status: 'finished' }) });
  app.says('NUDGE a1: how is it going?');
  await app.rests();
  for (let n = 1; n <= 3; n++) {
    await when(app, () => typed(app, 'a1').length === n && app.went('send_input').filter((a) => a.session.Agent === 'a1' && a.data === '\r').length === n);
    await settled();
    app.put('a1', { alive: false });
    if (n === 3) break;
    await passes(app, n === 1 ? 1 : 15);
    await when(app, () => wakes(app, 'a1') === n);
    app.put('a1', { alive: true });
  }
  await passes(app, 60);
  await settled();
  assert.equal(typed(app, 'a1').length, 3);
  assert.deepEqual(waiting(app, 'a1'), []);
  assert.match(app.did().join('\n'), /not taken: .*its session closed 3 times before starting on it/);
});

test('a command typed as the app went is not run a second time', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer({ alive: true, status: 'finished' }) });
  await app.m.enqueue(app.m.getState().agents.a1, '! npm run deploy', { stay: true });
  app.dies();
  const next = await start({ queue: true, worktrees: FIX, agents: fixer({ status: 'finished' }), storage: app.storage });
  await passes(next, 3);
  assert.deepEqual([waiting(next, 'a1'), wakes(next, 'a1')], [[], 0]);
});

test('an answer that may only go now is never sent later, though its thread closes on it', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer({ alive: true, status: 'finished' }) });
  await app.m.enqueue(app.m.getState().agents.a1, 'yes, that one', { stay: true, onlyNow: true });
  app.put('a1', { alive: false });
  await passes(app, 1);
  assert.deepEqual(waiting(app, 'a1'), []);
  await passes(app, 3);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual([typed(app, 'a1').length, waiting(app, 'a1'), wakes(app, 'a1')], [1, [], 0]);
});

test('a server that stops mid-nudge: its lead hears the message is kept, not to write it again', async () => {
  const app = await start({ queue: true, worktrees: FIX, agents: fixer() });
  app.says('NUDGE a1: how is it going?');
  await app.rests();
  await when(app, () => wakes(app, 'a1') === 1);
  app.dies();
  const next = await start({ queue: true, worktrees: FIX, agents: fixer(), storage: app.storage, records: app.records });
  await when(next, () => /restarted while/.test(next.toLead()));
  assert.match(next.toLead(), /kept and will go in: don't write it again/);
  assert.equal(waiting(next, 'a1').length, 1);
});

test('why a message waits, in the words its lead is given', async () => {
  const held = (over, items) => start({ queue: false, worktrees: FIX, agents: fixer(over), state: { queue: { a1: items } } }).then((app) => app.m.asleepWith('a1'));
  const item = { id: 'q0', text: 'go on', at: 1 };
  assert.match(await held({}, [item]), /asleep; Observatory is starting it/);
  assert.match(await held({}, [{ ...item, notBefore: Date.now() + 3_600_000 }, { ...item, id: 'q1' }]), /1 earlier message waiting, the first of them held until 20/);
  assert.match(await held({}, [{ ...item, editing: 'main' }, { ...item, id: 'q1' }]), /open to edit/);
  for (const alive of [false, true]) assert.match(await held({ status: 'terminated', alive }, [item]), /stopped with an error/);
  assert.equal(await held({ status: 'running', alive: true }, [item]), null);
});

test('what became of a prompt', () => {
  const item = { id: 'q', text: 'go on' };
  const idle = { status: 'finished', status_changed_at: 5, alive: true };
  const g = { item, agent: 'a', typed: { at: 1_000, since: 5 } };
  assert.equal(fateOf({ item, agent: 'a' }, idle, 2_000), 'going');
  assert.equal(fateOf(g, idle, 2_000), 'going');
  assert.equal(fateOf(g, idle, 62_000), 'silent');
  assert.equal(fateOf(g, { ...idle, alive: false }, 2_000), 'back');
  assert.equal(fateOf(g, { ...idle, status_changed_at: 6, alive: false }, 2_000), 'in');
  assert.equal(fateOf(g, { ...idle, status: 'running' }, 2_000), 'in');
  assert.equal(fateOf(g, { ...idle, archived: true, alive: false }, 2_000), 'in');
  assert.equal(fateOf(g, undefined, 2_000), 'in');
  assert.equal(fateOf(g, { ...idle, alive: false }, 2 * 3_600_000), 'silent', 'too old to send again');
  assert.deepEqual(['/clear', '! npm test', 'exit', 'exit the loop early', 'go on'].map((t) => startsTurn(t, idle)), [false, false, false, true, true]);
  const w = new Wakes();
  assert.equal(w.due('a', 0), true);
  w.fail('a', 0);
  assert.deepEqual([w.due('a', 59_000), w.due('a', 60_000)], [false, true]);
  w.fail('a', 60_000);
  assert.deepEqual([w.due('a', 300_000), w.due('a', 360_000)], [false, true]);
});
