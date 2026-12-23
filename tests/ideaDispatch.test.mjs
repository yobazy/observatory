// Ideas sent through Dispatch: which line, task and project each ends up as,
// and which are marked started; and an idea that couldn't be saved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const t = (globalThis.__ideas = { state: { prefs: {}, projects: {} }, said: [], fails: false });
const STUBS = {
  './store': `const t = globalThis.__ideas; export const getState = () => t.state; export const useAppState = getState; export const flash = (m) => t.said.push(m);
    export const setState = (p) => { t.state = { ...t.state, ...(typeof p === 'function' ? p(t.state) : p) }; };`,
  './theme': `import { setState } from ${JSON.stringify('stub:store')}; const t = globalThis.__ideas;
    export const savePrefs = async (prefs) => { setState({ prefs }); await null; if (t.fails) throw new Error('disk full'); };`,
  './ideaProject': 'export const listedRepo = (s, repo) => repo; export const underListed = (s, ideas) => ideas;',
  './markDone': 'export const UNDO_MS = 6000;',
};
const stub = (name) => ({ url: `data:text/javascript,${encodeURIComponent(STUBS[name])}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'stub:store') return stub('./store');
    if (ctx.parentURL?.endsWith('/ideas.ts')) return STUBS[spec] ? stub(spec) : next(spec.startsWith('./') ? `${spec}.ts` : spec, ctx);
    return next(spec, ctx);
  },
});
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };

const { dispatchItems, parseList, pasteList, reloadItems } = await import('../src/nebula/dispatch.ts');
const { addLines, alreadyStarted, fromIdeas, ideaLines, inOwnProjects, notListed } = await import('../src/nebula/ideaDispatch.ts');
const { becameThreads } = await import('../src/nebula/ideaList.ts');
const { allBatches, cancelPendingTask, dismissBatch, dispatchPlan, makeBatch, routableItems, undismissBatch } = await import('../src/nebula/batch.ts');
const { addIdea } = await import('../src/nebula/ideas.ts');

const idea = (id, text, project = null, o = {}) => ({ id, text, project, createdAt: 0, ...o });
const ideas = [idea('i1', '- Add a wishlist\nwith sharing', '/r/shop'), idea('i2', 'Write the release notes')];
const ids = (text) => fromIdeas(parseList(text), ideas).map((f) => f.ideaId);

test('each line of the list keeps its idea, edited or moved', () => {
  assert.deepEqual(ids(ideaLines(ideas)), ['i1', 'i2']);
  assert.deepEqual(ids('Write the release notes\nAdd a wishlist with sharing'), ['i2', 'i1']);
  assert.deepEqual(ids('Add a wishlist, private at first\nWrite the release notes'), ['i1', 'i2']);
  // One taken out, or written in: only the ones still as they were.
  assert.deepEqual(ids('Write the release notes'), ['i2']);
  assert.deepEqual(ids('Buy milk\nWrite the release notes\nCall Ana'), [undefined, 'i2', undefined]);
});

test('ideas are started by their tasks: not ones left on your list, nor sent twice', () => {
  pasteList(ideaLines(ideas), (items) => fromIdeas(items, ideas));
  const items = dispatchItems();
  assert.deepEqual(notListed(ideas, items), []);
  const task = (id, sourceItemIds, o) => ({ id, sourceItemIds, text: 'x', target: 'project', projectId: 'p1', confidence: 1, planCheckpoint: false, ...o });
  const both = makeBatch({ tasks: [task('t1', items.map((i) => i.id))], at: 0 }, items, {}, 'b1');
  assert.deepEqual(both.tasks[0].ideaIds, ['i1', 'i2']);
  // "You", with nothing to book it: it stays on the list, not started.
  assert.equal(makeBatch({ tasks: [task('t1', [items[0].id], { target: 'you' })], at: 0 }, items, {}, 'b2').tasks[0].ideaIds, undefined);
  // Started some other way while it waited on the list.
  assert.deepEqual([...alreadyStarted(items, [{ ...ideas[0], startedAs: 'a1' }, ideas[1]])], [items[0].id]);
});

test("an idea's task goes in the idea's own project, whatever the router said", () => {
  const items = [{ id: 'x1', ideaId: 'i1', project: '/r/shop' }, { id: 'x2', ideaId: 'i2', project: null }];
  const ctx = { cards: [], worktrees: [], projects: [], sessions: [], items: [] };
  const at = (tasks) => inOwnProjects(tasks, items, (r) => (r === '/r/shop' ? 'shop' : null), (id, r) => r === '/r/shop' && ['shop', 'shop-pc'].includes(id), ctx).map((x) => x.projectId);
  const task = (projectId, from) => ({ id: projectId, sourceItemIds: [from], text: '', target: 'project', projectId });
  assert.deepEqual(at([task('blog', 'x1'), task('blog', 'x2')]), ['shop', 'blog']);
  // Another machine's copy of it is still it.
  assert.deepEqual(at([task('shop-pc', 'x1')]), ['shop-pc']);
});

test('a dispatched idea becomes its thread, and is back to start if its task was cancelled', () => {
  const sent = ['i1', 'i2', 'i3'].map((id) => idea(id, id, null, { startedAs: 'dispatch' }));
  const got = becameThreads(
    [
      { ideaIds: ['i1'], state: 'launched', agentId: 'a1' },
      { ideaIds: ['i2', 'i3'], state: 'cancelled' },
      // i3 is in this one too, still to go.
      { ideaIds: ['i3'], state: 'pending' },
    ],
    sent,
  );
  assert.deepEqual(got.map((g) => [g.idea, g.as]), [['i1', 'a1'], ['i2', 'open'], ['i3', null]]);
});

test("an idea whose task failed is back to start once its batch is dismissed, and taken back if it's retried", () => {
  const failed = { ideaIds: ['i1'], state: 'failed' };
  const at = (tasks, startedAs) => becameThreads(tasks, [idea('i1', 'x', null, { startedAs })]).map((g) => g.as);
  // On the board it can still be retried, so its idea is still out.
  assert.deepEqual(at([failed], 'dispatch'), []);
  assert.deepEqual(at([{ ...failed, dismissed: true }], 'dispatch'), ['open']);
  assert.deepEqual(at([{ ideaIds: ['i1'], state: 'blocked', dismissed: true }], 'dispatch'), ['open']);
  assert.deepEqual(at([{ ideaIds: ['i1'], state: 'blocked' }], 'dispatch'), []);
  // Not while another task has it.
  assert.deepEqual(at([{ ...failed, dismissed: true }, { ideaIds: ['i1'], state: 'pending' }], 'dispatch'), [null]);
  // Said once: sent again since, it's that task's to say.
  const back = { ...failed, dismissed: true, ideasBack: true };
  assert.deepEqual(at([back], 'dispatch'), []);
  // Undo puts the batch back, or Retry sends it: out again, unless it became a thread.
  assert.deepEqual(at([{ ...back, dismissed: false }], null), ['dispatch']);
  assert.deepEqual(at([{ ...back, dismissed: false, state: 'pending' }], 'a9'), [null]);
});

test("a second list typed in the same box isn't taken for the ideas already added", () => {
  localStorage.removeItem('observatory.dispatch');
  reloadItems();
  const sent = [ideas[1]];
  assert.equal(addLines('  ', sent), null);
  const left = addLines(ideaLines(sent), sent);
  addLines('Buy milk', left);
  assert.deepEqual(dispatchItems().map((i) => [i.text, i.ideaId]), [['Write the release notes', 'i2'], ['Buy milk', undefined]]);
});

test('a cancelled idea sent again is on the list once, also after its old batch is cleared', () => {
  localStorage.removeItem('observatory.dispatch');
  reloadItems();
  const send = () => {
    const sent = notListed([ideas[1]], routableItems(dispatchItems(), allBatches()));
    pasteList(ideaLines(sent), (items) => fromIdeas(items, sent));
  };
  pasteList('Buy milk');
  send();
  const [, line] = dispatchItems();
  const plan = { tasks: [{ id: 't1', sourceItemIds: [line.id], text: 'x', target: 'project', projectId: 'p1', confidence: 1, planCheckpoint: false }], at: 0 };
  const batch = dispatchPlan(plan, dispatchItems(), {});
  assert.equal(cancelPendingTask(batch.id, batch.tasks[0].id), true);
  send();
  dismissBatch(batch.id);
  assert.deepEqual(routableItems(dispatchItems(), allBatches()).map((i) => i.text), ['Buy milk', 'Write the release notes']);
  // Undo doesn't bring the old line back, nor take the new one.
  undismissBatch(batch.id);
  assert.equal(routableItems(dispatchItems(), allBatches()).length, 2);
});

test("an idea that couldn't be saved isn't left behind, so trying again adds one", async () => {
  t.state.prefs = { ideas: [ideas[1]] };
  t.fails = true;
  assert.equal(await addIdea('Keep me once', null, { kind: 'ideas' }), null);
  assert.deepEqual(t.state.prefs.ideas.map((i) => i.text), ['Write the release notes']);
  t.fails = false;
  await addIdea('Keep me once', null, { kind: 'ideas' });
  assert.deepEqual(t.state.prefs.ideas.map((i) => i.text), ['Keep me once', 'Write the release notes']);
});
