// The Mac app's own part of whose news a thread's is (given.ts, S194): the
// unread mark goes and comes back, and a banner waits until it's yours.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = (globalThis.__given = { asked: [], origins: {}, asks: new Set() });
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(`const w = globalThis.__given; ${code}`)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === './client') return js('export const statusChanged = () => {}; export const isPreview = () => false;');
    if (spec === './hubs') return js('export const invokeOn = async (m, cmd, a) => (w.asked.push([m, cmd, a.threads.map((t) => t.id)]), w.origins);');
    if (spec === './decisions') return js('export const asksNow = (a) => w.asks.has(a.id);');
    return next(/^\.{1,2}\/[^.]+$/.test(spec) ? `${spec}.ts` : spec, ctx);
  },
});
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { answersAgent, givenNow, learnedMore, startGiven, tellIfYours } = await import('../src/nebula/given.ts');
const { held } = await import('../src/nebula/holds.ts');
const { getState, setState } = await import('../src/nebula/store.ts');

const NOW = Date.now();
const row = (id, over = {}) => {
  const a = held({ id, name: id, kind: 'claude', session_id: id, status: 'finished', status_changed_at: NOW - 60_000, unseen: true, alive: true, archived: false, worktree_id: 'W', recent_prompts: [{ text: 'Build it', submitted_at: NOW - 90_000 }], ...over });
  setState((s) => ({ agents: { ...s.agents, [id]: a } }));
};
const kid = () => getState().agents.kid;
// The app's waits run on a clock the tests move, so none hangs on how busy the machine is.
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
/** `ms` on: what was due by then has run, and what it asked for has come back. */
const later = async (ms) => {
  mock.timers.tick(ms);
  await new Promise((r) => setImmediate(r));
};

test("what a thread did for another shows as read, and as it was once it's yours", async () => {
  setState({ loaded: true, worktrees: { W: { id: 'W', project_id: 'P', is_main: false } } });
  row('lead', { unseen: false, status: 'running' });
  row('kid');
  assert.equal(answersAgent(getState(), kid()), false);
  w.origins = { kid: { by: 'lead', app: false, wrote: false } };
  const stop = startGiven();
  await later(700);
  assert.deepEqual(w.asked[0], [null, 'thread_origins', ['lead', 'kid']]);
  assert.deepEqual([...givenNow(getState())], [['kid', 'work']]);
  assert.equal(kid().unseen, false);
  // The daemon's own word of the same turn doesn't bring it back.
  row('kid');
  assert.equal(kid().unseen, false);

  // Its banner waits, and goes once its reply is read and asks you something.
  const told = [];
  const tell = (a, from) => told.push([a.id, from]);
  tellIfYours(kid(), 'running', tell);
  learnedMore();
  assert.deepEqual(told, []);
  w.asks.add('kid');
  learnedMore();
  assert.deepEqual([told, kid().unseen, answersAgent(getState(), kid())], [[['kid', 'running']], true, false]);
  w.asks.clear();
  learnedMore();
  assert.equal(kid().unseen, false);

  // One about a turn that's over is dropped.
  tellIfYours(kid(), 'running', tell);
  row('kid', { status: 'running', status_changed_at: NOW, unseen: false });
  assert.equal(told.length, 1);
  // A prompt is always yours, and so is it all once the lead is gone.
  row('kid', { status: 'needs_feedback', status_changed_at: NOW + 1, unseen: false });
  assert.equal(answersAgent(getState(), kid()), false);
  row('kid', { status_changed_at: NOW + 2 });
  assert.equal(kid().unseen, false);
  row('lead', { archived: true });
  assert.equal(kid().unseen, true);
  stop();
});

test('a failure whose time is over is on the lists at once, though nothing in it was unread', async () => {
  row('lead', { archived: false, unseen: false, status: 'finished', status_changed_at: NOW - 3_600_000 });
  row('kid', { status: 'terminated', unseen: false, status_changed_at: Date.now() - 10 * 60_000 + 1_500 });
  const stop = startGiven();
  const told = [];
  assert.equal(answersAgent(getState(), kid()), true);
  tellIfYours(kid(), 'running', (a) => told.push(a.id));
  const was = getState().agents;
  await later(1_499);
  assert.equal(answersAgent(getState(), kid()), true);
  assert.deepEqual(told, []);
  await later(1);
  assert.equal(answersAgent(getState(), kid()), false);
  assert.notEqual(getState().agents, was);
  assert.deepEqual(told, ['kid']);
  stop();
});
