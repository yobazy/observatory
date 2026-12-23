// Good news that waits for the rest of its burst (leadSettle.ts) still wakes
// its lead, whatever happens during the wait: through the app's own runners
// (support/leadApp.mjs), on a clock the test moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEAD, settled, start, until } from './support/leadApp.mjs';

const P = '[observatory] ';
const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const thread = (id, over = {}) => ({ [id]: { id, name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: `s${id}`, status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, recent_prompts: [], ...over } });
const TOLD = ['observatory.leadDesk', JSON.stringify({ L: { told: true, rules: 2 } })];
/** A task the lead started, so its PR's news wakes it. */
const started = () => new Map([TOLD, ['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, tasks: [{ leadId: 'L', projectId: 'p', batchId: 'b', taskId: 't', branch: 'fix', at: Date.now() - 900_000, told: true, agentId: 'a1' }] })]]);
/** A thread of yours the lead nudged, so it waits to hear of its turn. */
const nudged = () => new Map([TOLD, ['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, nudges: [{ leadId: 'L', agentId: 'a1', at: Date.now() }] })]]);
const pr = (state, checks, failing = []) => ({ w1: { kind: 'found', at: Date.now(), pr: { number: 12, url: 'https://github.com/acme/shop/pull/12', state, headOid: HEAD, checks, failing } } });
const typed = (...apps) => apps.flatMap((app) => app.went('send_input').map((a) => a.data)).join('\n');
const count = (text, part) => text.split(part).length - 1;
const PASSED = `${P}CI passed #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12: every check passed`;

test('a turn the lead waits to hear of still wakes it when the thread has moved on by the time the wait is over', async () => {
  const app = await start({ storage: nudged(), worktrees: FIX, agents: thread('a1') });
  await app.rests();
  app.put('a1', { status: 'finished', status_changed_at: 60 });
  await until(() => app.record().held.some((l) => l.startsWith(`${P}finished: Fix on fix (agent a1)`)));
  // It asks you something a minute later: the desk shows that, and it takes the place of "finished" in what's held.
  await app.later(60_000);
  app.put('a1', { status: 'needs_feedback', status_changed_at: 70 });
  await until(() => app.record().held.some((l) => l.startsWith(`${P}needs you: Fix on fix (agent a1)`)));
  assert.equal(typed(app), '');
  await app.later(61_000);
  await app.later(21_000);
  await until(() => typed(app).includes('needs you: Fix on fix (agent a1)'));
  assert.equal(count(typed(app), P), 1);
  assert.deepEqual(app.record().held, []);
});

test("good news isn't given up on, however long the lead's machine is out of reach when its wait ends", async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await app.later(110_000);
  app.away = 'the machine is out of reach';
  // Twenty minutes: far past every retry there used to be.
  for (let i = 0; i < 60; i++) await app.later(20_000);
  assert.equal(typed(app), '');
  app.away = null;
  for (let i = 0; i < 6; i++) await app.later(20_000);
  await until(() => typed(app).includes('CI passed #12'));
  assert.equal(count(typed(app), 'CI passed #12'), 1);
});

test('good news held by a copy of the app that then quits wakes the lead from the copy that takes it over', async () => {
  const at = { worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') };
  const one = await start({ ...at, storage: started() });
  await one.rests();
  one.m.setState({ prs: pr('open', 'passing') });
  await until(() => one.record().held.includes(PASSED));
  await one.later(30_000);
  one.dies();
  // The other copy was open all along, and saw the same checks pass.
  const two = await start({ ...at, prs: pr('open', 'passing'), storage: started(), beside: one });
  two.put('L', { status: 'finished', status_changed_at: 99 });
  await settled();
  for (let i = 0; i < 12; i++) await two.later(20_000);
  await until(() => typed(two).includes('CI passed #12'));
  assert.equal(count(typed(one, two), 'CI passed #12'), 1);
  // And once: nothing more comes of it.
  for (let i = 0; i < 12; i++) await two.later(20_000);
  assert.equal(count(typed(one, two), P), 1);
});

test('good news that waits is in the traffic log once, from its thread, as what breaks is', async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await until(() => app.record().held.includes(PASSED));
  for (let i = 0; i < 8; i++) await app.later(20_000);
  await until(() => typed(app).includes('CI passed #12'));
  assert.deepEqual(app.went('traffic_write').map((a) => [a.from, a.to, a.kind, a.text]), [['a1', 'L', 'update', PASSED]]);
});

test("good news noticed while the lead's machine was out of reach wakes the lead once it's back", async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  await app.rests();
  // The checks pass, and are noted as told, just before the machine goes: the line is still on its way to it.
  let gone = false;
  app.onRecord = (cmd, args) => {
    if (gone) throw new Error('the machine is out of reach');
    if (cmd === 'lead_record_write' && args.record.told.length) gone = true;
  };
  app.m.setState({ prs: pr('open', 'passing') });
  for (let i = 0; i < 12; i++) await app.later(20_000);
  assert.equal(typed(app), '');
  app.onRecord = null;
  for (let i = 0; i < 12; i++) await app.later(20_000);
  await until(() => typed(app).includes('CI passed #12'));
  assert.equal(count(typed(app), 'CI passed #12'), 1);
});

test('good news that went under a message of yours, or with a failure, wakes nobody a second time', async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await until(() => app.record().held.includes(PASSED));
  await app.m.sayToLead(app.m.getState().agents.L, 'Where are we?');
  await settled();
  assert.match(typed(app), /Where are we\?\n\n\[observatory\] CI passed #12/);
  // Something routine is held after it: that alone is no reason to wake it.
  app.put('a1', { status: 'finished', status_changed_at: 60 });
  await until(() => app.record().held.length === 1);
  for (let i = 0; i < 12; i++) await app.later(20_000);
  assert.equal(count(typed(app), P), 1);
  assert.equal(app.record().held.length, 1);
});

test('a burst of good news past what is kept still wakes the lead once, told that the oldest were dropped', async () => {
  const worktrees = {};
  const agents = {};
  const prs = {};
  const tasks = [];
  for (let i = 0; i < 45; i++) {
    worktrees[`w${i + 1}`] = { id: `w${i + 1}`, project_id: 'p', path: `/r-wt/b${i}`, branch: `b${i}`, is_main: false };
    Object.assign(agents, thread(`t${i}`, { worktree_id: `w${i + 1}`, name: `Task ${i}` }));
    prs[`w${i + 1}`] = { kind: 'found', at: Date.now(), pr: { number: 100 + i, url: `https://github.com/acme/shop/pull/${100 + i}`, state: 'open', headOid: HEAD, checks: 'pending', failing: [] } };
    tasks.push({ leadId: 'L', projectId: 'p', batchId: 'b', taskId: `k${i}`, branch: `b${i}`, at: Date.now() - 900_000, told: true, agentId: `t${i}` });
  }
  const app = await start({ storage: new Map([TOLD, ['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, tasks })]]), worktrees, agents, prs });
  await app.rests();
  for (let i = 0; i < 45; i++) {
    app.m.setState((s) => ({ prs: { ...s.prs, [`w${i + 1}`]: { ...s.prs[`w${i + 1}`], pr: { ...s.prs[`w${i + 1}`].pr, checks: 'passing' } } } }));
    await settled();
  }
  await until(() => app.record().held.some((l) => l.includes('CI passed #144')));
  assert.equal(typed(app), '');
  await app.later(121_000);
  await app.later(21_000);
  await until(() => typed(app).includes('CI passed #144'));
  const got = typed(app);
  assert.equal(app.went('send_input').filter((a) => a.data.includes(P)).length, 1);
  assert.match(got, /more routine updates than Observatory keeps came before these/);
  assert.equal(count(got, 'CI passed #'), 39);
  assert.doesNotMatch(got, /CI passed #10[0-5]:/);
});

test("a wake that fails as it's sent is tried again a minute later, and goes once", async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await until(() => app.record().held.includes(PASSED));
  // Each time the line is typed to it, whether or not that goes.
  const tries = () => app.went('send_input').filter((a) => a.data.includes('CI passed #12')).length;
  app.refuse = (cmd) => cmd === 'send_input';
  for (let i = 0; i < 7; i++) await app.later(20_000);
  assert.equal(tries(), 1);
  // It didn't go: the line is held again, with its wake.
  assert.deepEqual(app.record().held, [PASSED]);
  assert.deepEqual(app.record().sending, []);
  app.refuse = null;
  // Not at once, and not at every look: a minute after it failed.
  await app.later(20_000);
  assert.equal(tries(), 1);
  for (let i = 0; i < 3; i++) await app.later(20_000);
  await until(() => tries() === 2);
  await settled();
  assert.deepEqual([app.record().held, app.record().wake], [[], undefined]);
  for (let i = 0; i < 12; i++) await app.later(20_000);
  assert.equal(tries(), 2);
});

test('a lead restarted while good news waits for it: the one it becomes is woken with it, the old one never', async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending'), daemon: (w) => (w === 'CreateAgent' ? { Agent: 'N' } : null) });
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await until(() => app.record().held.includes(PASSED));
  await app.later(30_000);
  await app.m.startProjectLead('p', { model: 'x', notes: '', level: 4 });
  const { L } = app.m.getState().agents;
  app.m.setState((s) => ({ agents: { ...s.agents, N: { ...L, id: 'N', session_id: 'leadN', archived: false, status: 'finished', status_changed_at: 80 } } }));
  await settled();
  for (let i = 0; i < 12; i++) await app.later(20_000);
  await until(() => app.went('send_input').some((a) => a.session?.Agent === 'N' && a.data.includes('CI passed #12')));
  assert.equal(count(typed(app), 'CI passed #12'), 1);
  assert.equal(app.went('send_input').filter((a) => a.session?.Agent === 'L').length, 0);
  assert.deepEqual(app.records.get('N').record.held, []);
});

const { addHeld, newRecord, parseRecord, sentHeld, takeHeld, tidy, wakeDue } = await import('../src/nebula/leadRecord.ts');

test("the wait is kept with the held lines: the first good news sets it, what's taken takes it along, and what didn't go brings it back", () => {
  const A = `${P}nudged a1`;
  const B = `${P}CI passed #12: Fix on fix (agent a1): every check passed`;
  const C = `${P}PR merged #12: Fix on fix (agent a1)`;
  let r = newRecord(1_000, true);
  // Routine lines alone never wake it.
  r = addHeld(r, 'b1', [A]);
  assert.equal(r.wake, undefined);
  assert.equal(wakeDue(r, 9e15), false);
  // The first good news starts the wait; more of it joins, and doesn't put it off.
  r = addHeld(r, 'b2', [B], 121_000);
  r = addHeld(r, 'b3', [C], 181_000);
  assert.equal(r.wake, 121_000);
  assert.deepEqual([wakeDue(r, 120_999), wakeDue(r, 121_000)], [false, true]);
  // A batch tried twice is added once, wait and all.
  assert.equal(addHeld(r, 'b3', [C], 5), r);
  // It reads back from disk as it was written.
  assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(r))), r);
  // Taken with a message: nothing is left to wake it for.
  const taken = takeHeld(r, 'me', 130_000, 's1');
  assert.deepEqual([taken.held, taken.wake, 'wake' in taken, taken.sending[0].wake], [[], undefined, false, 121_000]);
  assert.equal(wakeDue(taken, 9e15), false);
  // It went: the wait is over. What's held next starts its own, or none.
  const went = sentHeld(taken, 's1', true);
  assert.deepEqual([went.sending, went.wake], [[], undefined]);
  assert.equal(addHeld(went, 'b4', [A]).wake, undefined);
  assert.equal(addHeld(went, 'b5', [B], 400_000).wake, 400_000);
  // It didn't go: the lines are held again, and wake it no sooner than asked.
  const back = sentHeld(taken, 's1', false, 190_000);
  assert.deepEqual([back.held, back.wake], [[A, C], 190_000]);
  // Good news held while that message was on its way keeps its own, earlier, wait.
  const during = addHeld(taken, 'b6', [B], 150_000);
  assert.equal(sentHeld(during, 's1', false, 190_000).wake, 150_000);
  assert.equal(sentHeld(during, 's1', true).wake, 150_000);
  // A copy that died sending a wake: the lead hears there's doubt, now.
  const left = tidy(taken, 'other', 130_000 + 6 * 60_000, () => 'not done');
  assert.deepEqual([left.held.length, left.wake, left.sending], [1, 130_000 + 6 * 60_000, []]);
  // The lead archived the thread whose "safe to close" was waiting: its own doing is no news to wake it for.
  const safe = addHeld(newRecord(1_000, true), 'c1', [`${P}safe to close: Fix on fix (agent a1): Merged`], 121_000);
  assert.equal(safe.wake, 121_000);
  const own = addHeld(safe, 'c2', [`${P}archived a1`, `${P}removed the worktree on fix`]);
  assert.deepEqual([own.held, own.wake, 'wake' in own], [[`${P}archived a1`, `${P}removed the worktree on fix`], undefined, false]);
  // Nor is a routine line about another thread, held before or after.
  assert.equal(addHeld(safe, 'c3', [`${P}archived a1`, `${P}needs you: Other on other (agent a2): Which way?`]).wake, undefined);
  const beside = addHeld(addHeld(newRecord(1_000, true), 'd1', [`${P}finished: Other on other (agent a2)`]), 'd2', [`${P}safe to close: Fix on fix (agent a1): Merged`], 121_000);
  assert.deepEqual([beside.wake, beside.waking], [121_000, [`${P}safe to close: Fix on fix (agent a1): Merged`]]);
  assert.equal(addHeld(beside, 'd3', [`${P}archived a1`]).wake, undefined);
  // What the same thread or PR did next is: the wait stands, for that.
  assert.equal(addHeld(safe, 'c4', [`${P}needs you: Fix on fix (agent a1): Which way?`]).wake, 121_000);
  assert.equal(addHeld(addHeld(newRecord(1_000, true), 'e1', [`${P}CI passed #12: Fix on fix (agent a1): every check passed`], 121_000), 'e2', [`${P}PR opened #12: Fix on fix (agent r1)`, `${P}archived a1`]).wake, 121_000);
  // Only the good news of a batch counts, not the routine lines held with it.
  const mixed = addHeld(newRecord(1_000, true), 'f1', [`${P}finished: Other on other (agent a2)`, `${P}safe to close: Fix on fix (agent a1)`], 121_000, [`${P}safe to close: Fix on fix (agent a1)`]);
  assert.equal(addHeld(mixed, 'f2', [`${P}archived a1`]).wake, undefined);
  // More lines than are kept push the good news out: the lead is still woken, and told some were dropped.
  const full = addHeld(safe, 'g1', Array.from({ length: 40 }, (_, i) => `${P}archived t${i}`));
  assert.deepEqual([full.held.length, full.held[0].includes('the oldest were dropped'), full.held.some((l) => l.includes('safe to close')), full.wake], [40, true, false, 121_000]);
  assert.equal(wakeDue(full, 121_000), true);
  // A wait left behind with nothing held (an older copy took the lines) doesn't wake it for routine lines.
  assert.equal(addHeld({ ...went, wake: 5 }, 'b7', [A]).wake, undefined);
  assert.equal(wakeDue({ held: [], wake: 5 }, 10), false);
});
