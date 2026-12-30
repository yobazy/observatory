// heldNow reads the app's state for heldUp: which thread has the step, whether
// its machine is reached, and whether every machine's threads are in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
const STUBS = {
  react: 'export const useEffect = () => {}, useReducer = () => [], useSyncExternalStore = () => {};',
  '@tauri-apps/api/core': 'export const invoke = async () => null;',
  './store': 'export const flash = () => {}, getState = () => ({}), useAppState = getState;',
  './client': 'export const isPreview = () => false;',
};
registerHooks({
  resolve(spec, ctx, next) {
    if (!ctx.parentURL?.endsWith('/sharedTaskStore.ts')) return next(spec, ctx);
    return STUBS[spec] ? js(STUBS[spec]) : next(`${spec}.ts`, ctx);
  },
});
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { heldNow } = await import('../src/nebula/sharedTaskStore.ts');
const { notePrefsIn } = await import('../src/nebula/landed.ts');

const HOUR = 3_600_000;
const task = { id: 't', project: 'p', title: 'x', steps: [{ owner: 'work', text: 'Build', thread: 'a1' }], run: { token: 'abc', thread: 'a1', end: 1, at: Date.now() - HOUR } };
const state = (o = {}) => ({ loaded: true, prefs: {}, hubs: {}, machineOf: {}, link: { state: 'connected' }, agents: {}, ...o });
const agents = (status) => ({ a1: { id: 'a1', status, status_changed_at: Date.now() - HOUR, archived: false } });
const STOPPED = 'Its thread stopped without reporting this step';
const GONE = 'Its thread is gone with this step open';

test("a stopped thread here waits on you, unless this machine's own link is down", () => {
  assert.equal(heldNow(state({ agents: agents('finished') }), task), STOPPED);
  assert.equal(heldNow(state({ agents: agents('running') }), task), null);
  assert.equal(heldNow(state({ agents: agents('finished'), link: { state: 'connecting' } }), task), null);
});

test("another machine's thread goes by that machine's link, not this one's", () => {
  const on = (hub, link) => state({ agents: agents('finished'), machineOf: { a1: 'pc' }, hubs: { pc: { state: hub, loaded: true } }, link: { state: link } });
  assert.equal(heldNow(on('connected', 'connecting'), task), STOPPED);
  assert.equal(heldNow(on('unreachable', 'connected'), task), null);
});

test("a thread that isn't listed is gone only once every machine's threads are in", () => {
  // Which machines there are isn't known yet.
  assert.equal(heldNow(state(), task), null);
  notePrefsIn();
  assert.equal(heldNow(state(), task), GONE);
  assert.equal(heldNow(state({ loaded: false }), task), null);
  assert.equal(heldNow(state({ hubs: { pc: { state: 'connecting', loaded: false } } }), task), null);
  assert.equal(heldNow(state({ prefs: { machineList: [{ name: 'pc', url: 'https://pc.example.ts.net:7420' }] } }), task), null);
});

test('a step with no thread, or of yours, waits on no thread', () => {
  notePrefsIn();
  assert.equal(heldNow(state(), { ...task, run: undefined, steps: [{ owner: 'work', text: 'Build' }] }), null);
  assert.equal(heldNow(state(), { ...task, steps: [{ owner: 'verify', text: 'Look', thread: 'a1' }] }), null);
});
