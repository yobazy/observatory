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
const TOLD = ['observatory.leadDesk', JSON.stringify({ L: { told: true } })];
const started = () => new Map([TOLD, ['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, tasks: [{ leadId: 'L', projectId: 'p', batchId: 'b', taskId: 't', branch: 'fix', at: Date.now() - 900_000, told: true, agentId: 'a1' }] })]]);
const pr = (state, checks, failing = []) => ({ w1: { kind: 'found', at: Date.now(), pr: { number: 12, url: 'https://github.com/acme/shop/pull/12', state, headOid: HEAD, checks, failing } } });
const typed = (app) => app.went('send_input').map((a) => a.data).join('\n');

test("what happens to a PR while its lead is busy waits in its queue as one message, a line per thread", async () => {
  const app = await start({ storage: started(), worktrees: FIX, agents: thread('a1'), prs: pr('open', 'pending') });
  const queue = () => (app.m.getState().queue.L ?? []).map((q) => q.text);
  app.m.setState({ prs: pr('open', 'failing', ['lint']) });
  await until(() => queue().length === 1);
  assert.deepEqual(queue(), [`${P}CI failed #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12: lint`]);
  app.m.setState({ prs: pr('open', 'passing') });
  await until(() => queue()[0].includes('CI passed'));
  app.m.setState({ prs: pr('merged', 'passing') });
  await until(() => queue()[0].includes('PR merged'));
  // The checks that failed are still said; that they passed since, the merge says.
  assert.deepEqual(queue(), [`${P}CI failed #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12: lint\n${P}PR merged #12: Fix on fix (agent a1) https://github.com/acme/shop/pull/12`]);
});

test("a lead isn't woken to hear its ARCHIVEs lost a race; they go, as one line, with the next thing it's told", async () => {
  // a3 was there once (the app saw it start) and went with its worktree.
  const lineage = ['observatory.lineage', JSON.stringify({ entries: { a3: { id: 'a3', startedBy: 'you', parent: null, at: 1 } }, used: [] })];
  const app = await start({ storage: new Map([TOLD, lineage]), worktrees: FIX, agents: { ...thread('a1', { archived: true, status: 'finished' }), ...thread('a2', { archived: true, status: 'finished' }) } });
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

test("an ARCHIVE of an id the app never saw may be a slip, so the lead hears at once", async () => {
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
