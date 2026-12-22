// A busy lead's lines through the app's own runners (support/leadApp.mjs):
// what piles up in its queue, and which refusals wake it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEAD, settled, start, until } from './support/leadApp.mjs';

const P = '[observatory] ';
const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const thread = (id, over = {}) => ({ [id]: { id, name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: `s${id}`, status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, recent_prompts: [], ...over } });
/** A task the lead started, so its PR's news wakes it. */
/** It has had the desk's rules, so they don't go along. */
const TOLD = ['observatory.leadDesk', JSON.stringify({ L: { told: true, rules: 2 } })];
const started = () => new Map([TOLD, ['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, tasks: [{ leadId: 'L', projectId: 'p', batchId: 'b', taskId: 't', branch: 'fix', at: Date.now() - 900_000, told: true, agentId: 'a1' }] })]]);
const pr = (state, checks, failing = []) => ({ w1: { kind: 'found', at: Date.now(), pr: { number: 12, url: 'https://github.com/acme/shop/pull/12', state, headOid: HEAD, checks, failing } } });
/** How many messages it was typed. */
const told = (app) => app.went('send_input').filter((a) => a.data.includes(P)).length;
const typed = (app) => app.went('send_input').map((a) => a.data).join('\n');

test("what happens to a PR while its lead is busy waits in its queue as one message, a line per thread", async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  const queue = () => (app.m.getState().queue.L ?? []).map((q) => q.text);
  app.m.setState({ prs: pr('open', 'failing', ['lint']) });
  await until(() => queue().length === 1);
  assert.deepEqual(queue(), [`${P}CI failed #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12: lint`]);
  app.m.setState({ prs: pr('open', 'passing') });
  await settled();
  app.m.setState({ prs: pr('merged', 'passing') });
  await app.later(121_000);
  await app.later(21_000);
  // The checks that failed are still said; that they passed since, the merge says.
  assert.deepEqual(queue(), [`${P}CI failed #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12: lint\n${P}PR merged #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12`]);
});

test('good news about a task the lead started wakes it once, two minutes after the first of it, and is kept over a restart', async () => {
  const at = { storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') };
  const app = await start(at);
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await app.later(60_000);
  app.m.setState({ prs: pr('merged', 'passing') });
  await app.later(50_000);
  assert.equal(typed(app), '');
  assert.deepEqual(app.record().held, [`${P}PR merged #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12`]);
  await app.later(11_000);
  await app.later(21_000);
  await until(() => typed(app).includes('PR merged #12'));
  assert.equal(told(app), 1);
  assert.doesNotMatch(typed(app), /CI passed/);
  assert.deepEqual(app.record().held, []);
  // Nothing more to wake it for.
  await app.later(300_000);
  assert.equal(told(app), 1);

  // The app quits during the wait: the next run wakes it when the wait is over.
  const first = await start(at);
  await first.rests();
  first.m.setState({ prs: pr('open', 'passing') });
  await first.later(30_000);
  first.dies();
  const next = await start({ ...at, prs: pr('open', 'passing'), storage: new Map(first.storage), records: first.records });
  next.put('L', { status: 'finished', status_changed_at: 99 });
  await next.later(60_000);
  assert.equal(typed(next), '');
  await next.later(65_000);
  await next.later(21_000);
  await until(() => typed(next).includes('CI passed #12'));
});

test('something breaking wakes the lead at once, with the good news that was waiting', async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await app.later(10_000);
  assert.equal(typed(app), '');
  app.m.setState({ prs: pr('open', 'failing', ['e2e']) });
  await until(() => typed(app).includes('CI failed #12'));
  assert.doesNotMatch(typed(app), /CI passed/);
  // The wait that was under way has nothing left to say.
  await app.later(300_000);
  assert.equal(told(app), 1);
});

test("a lead isn't woken to hear its ARCHIVEs lost a race; they go, as one line, with the next thing it's told", async () => {
  // a3 was a task of this lead's, and went with its worktree.
  const tasks = ['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, tasks: [{ leadId: 'L', projectId: 'p', batchId: 'b', taskId: 't', branch: 'gone', at: Date.now() - 900_000, told: true, agentId: 'a3', closed: true }] })];
  const app = await start({ storage: new Map([TOLD, tasks]), worktrees: FIX, agents: { ...thread('a1', { archived: true, status: 'finished' }), ...thread('a2', { archived: true, status: 'finished' }) } });
  app.says('ARCHIVE a1: merged\nARCHIVE a2: merged\nARCHIVE a3: merged');
  await app.rests();
  await until(() => app.m.deskRecord('L').held.length === 3);
  assert.doesNotMatch(typed(app), /refused/);
  // The desk's log has each as it happened.
  assert.deepEqual(app.did(), [`${P}refused ARCHIVE a1: that thread is archived`, `${P}refused ARCHIVE a2: that thread is archived`, `${P}refused ARCHIVE a3: no thread has that id`]);
  await app.m.sayToLead(app.m.getState().agents.L, 'Anything left to tidy?');
  await settled();
  assert.match(typed(app), /Anything left to tidy\?\n\n\[observatory\] refused ARCHIVE a1, a2: that thread is archived\n\[observatory\] refused ARCHIVE a3: no thread has that id/);
  assert.deepEqual(app.record().held, []);
});

test("an ARCHIVE of an id none of the lead's lines ever named may be a slip, so it hears at once", async () => {
  const app = await start({ storage: new Map([TOLD]), worktrees: FIX });
  app.says('ARCHIVE a3: merged');
  await app.rests();
  await until(() => /refused ARCHIVE a3: no thread has that id/.test(typed(app)));
});

test('a refusal that leaves something undone wakes it at once', async () => {
  const app = await start({ worktrees: FIX, agents: thread('a1', { status: 'finished' }) });
  app.says('ARCHIVE a1: merged');
  await app.rests();
  await until(() => /refused ARCHIVE a1: /.test(typed(app)));
});

test('a lead running on the rules from before hears what changed once, with the next thing it is sent', async () => {
  const app = await start({ storage: new Map([['observatory.leadDesk', JSON.stringify({ L: { told: true } })]]), worktrees: FIX });
  await app.rests();
  const lead = () => app.m.getState().agents.L;
  await app.m.sayToLead(lead(), 'Morning.');
  await settled();
  assert.match(typed(app), /Morning\.\n\n\[observatory\] how your lines arrive changed: routine lines now come as one per thread/);
  await app.m.sayToLead(lead(), 'And again.');
  await settled();
  assert.equal(typed(app).split('how your lines arrive changed').length - 1, 1);
});

test("good news whose wake can't go when its wait is over goes once it can: the record out of reach, the Mac asleep, the lead restarted", async () => {
  const at = () => ({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  // The lead's machine doesn't answer as the two minutes end.
  const far = await start(at());
  await far.rests();
  far.m.setState({ prs: pr('open', 'passing') });
  await far.later(110_000);
  far.away = 'the machine is out of reach';
  await far.later(15_000);
  assert.equal(typed(far), '');
  far.away = null;
  await far.later(30_000);
  await far.later(21_000);
  await until(() => typed(far).includes('CI passed #12'));

  // Asleep through the wait and long after: it still goes on waking.
  const slept = await start(at());
  await slept.rests();
  slept.m.setState({ prs: pr('open', 'passing') });
  await slept.later(10_000);
  slept.clock.ahead += 20 * 60_000;
  await slept.later(2_000);
  await slept.later(21_000);
  await until(() => typed(slept).includes('CI passed #12'));

  // Restarted during the wait: the new lead has the line, and is the one woken.
  const app = await start(at());
  await app.rests();
  app.m.setState({ prs: pr('open', 'passing') });
  await app.later(10_000);
  app.put('L', { archived: true });
  app.m.setState((s) => ({ agents: { ...s.agents, L2: { ...s.agents.L, id: 'L2', archived: false, status: 'finished', session_id: 'lead2' } } }));
  app.m.saveCard('p', { lead: { agentId: 'L2', model: 'x', notes: '', level: 4, startedAt: 2 } });
  app.records.set('L2', { rev: 1, record: { ...app.record(), holder: null } });
  app.records.set('L', { rev: 9, record: { ...app.record(), held: [] } });
  await app.later(115_000);
  await app.later(21_000);
  await app.later(21_000);
  await until(() => app.went('send_input').some((a) => a.session?.Agent === 'L2' && a.data.includes('CI passed #12')));
});
