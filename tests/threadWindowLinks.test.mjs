// What a thread's window and the main one tell each other, with
// threadWindows.ts itself loaded once as each, over one stand-in event bus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = (globalThis.__windows = { who: null, listeners: [], sides: {}, invoked: [], opened: [], closedEditors: [] });
for (const who of ['main', 'thread'])
  w.sides[who] = { state: { view: 'sessions', selectedSession: { Agent: 'T1' }, agents: { T1: {}, T2: {} }, worktrees: {}, terminals: {}, queue: {} }, subs: new Set() };

const G = 'const w = globalThis.__windows;';
const STUBS = {
  react: 'export const useEffect = (fn) => void fn();',
  '@tauri-apps/api/core': `${G} export const invoke = async (cmd) => void w.invoked.push(cmd);`,
  // As Tauri's: a page hears an event whichever window it was sent to.
  '@tauri-apps/api/event': `${G} export const emit = async (event, payload) => w.listeners.forEach((l) => l.event === event && l.fn({ payload }));
    export const emitTo = (_label, event, payload) => emit(event, payload);
    export const listen = async (event, fn) => (w.listeners.push({ event, fn }), () => {});`,
  './client': 'export const IS_WEB = false; export const isPreview = () => false; export const statusChanged = () => {};',
  './queue': `${G} export const windowClosed = (label) => void w.closedEditors.push(label);
    export const adoptQueueChange = () => {}, noteTyped = () => {}, onQueueChange = () => () => {}, onThreadTyped = () => () => {};`,
  './threadTabsStore': `${G} export const openTab = (key) => void w.opened.push(key);`,
};
const side = (who) => `${G} const me = w.sides.${who}; export const flash = () => {}; export const listedProject = (_s, id) => id; export const getState = () => me.state;
  export const setState = (p) => { me.state = { ...me.state, ...(typeof p === 'function' ? p(me.state) : p) }; [...me.subs].forEach((l) => l()); };
  export const subscribe = (l) => (me.subs.add(l), () => me.subs.delete(l));`;
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    const who = /threadWindows\.ts\?(main|thread)$/.exec(ctx.parentURL ?? '')?.[1];
    if (!who) return next(spec, ctx);
    if (spec === './store') return js(side(who));
    if (spec === './ownThread') return js(`export const OWN_THREAD = ${who === 'thread' ? '"T1"' : 'null'}; export const WINDOW_LABEL = "${who === 'thread' ? 'thread-T1' : 'main'}";`);
    return STUBS[spec] ? js(STUBS[spec]) : next(spec.startsWith('./') ? `${spec}.ts` : spec, ctx);
  },
});
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = { hasFocus: () => false };

(await import('../src/nebula/threadWindows.ts?main')).useThreadWindows();
(await import('../src/nebula/threadWindows.ts?thread')).useMainWindow();
await new Promise((r) => setTimeout(r));
const { main, thread } = w.sides;
const set = (s, p) => {
  s.state = { ...s.state, ...p };
  [...s.subs].forEach((l) => l());
};

test('a thread or terminal picked in a thread window opens in the main one, and the window stays on its thread', () => {
  set(thread, { selectedSession: { Agent: 'T2' } });
  assert.deepEqual(thread.state.selectedSession, { Agent: 'T1' });
  assert.deepEqual(w.opened, ['a:T2']);
  assert.ok(w.invoked.includes('show_main_window'));
  // A run terminal it just started, which the main window hasn't heard of yet.
  set(thread, { selectedSession: { Terminal: 'R1' } });
  assert.deepEqual(thread.state.selectedSession, { Agent: 'T1' });
  assert.deepEqual(w.opened, ['a:T2']);
  set(main, { terminals: { R1: {} } });
  set(main, {});
  assert.deepEqual(w.opened, ['a:T2', 't:R1']);
});

test('a thread window is in its thread\'s project, and another picked there shows in the main one', () => {
  set(thread, { agents: { T1: { worktree_id: 'W1' }, T2: {} }, worktrees: { W1: { project_id: 'P1' } }, selectedProject: 'P0' });
  assert.equal(thread.state.selectedProject, 'P1');
  assert.equal(main.state.selectedProject, undefined);
  set(thread, { selectedProject: 'P2' });
  assert.equal(thread.state.selectedProject, 'P1');
  assert.equal(main.state.selectedProject, 'P2');
});

test('a page asked for in a thread window opens in the main one', () => {
  set(thread, { view: 'review', review: 'W1' });
  assert.equal(thread.state.view, 'sessions');
  assert.equal(main.state.view, 'review');
  assert.equal(main.state.review, 'W1');
});

test('a thread window that closed lets go of the message it had open to edit', () => {
  w.listeners.filter((l) => l.event === 'threads://gone').forEach((l) => l.fn({ payload: 'thread-T1' }));
  assert.deepEqual(w.closedEditors, ['thread-T1']);
});
