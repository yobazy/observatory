// A thread's own window shows each thread as the main window does, and what
// you answer, stop or ask for there is the main window's to act on: the real
// stores, holds and window code, loaded once as each window, over one
// stand-in event bus. The daemon's rows go to each, as each is connected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const w = (globalThis.__status = { listeners: [], shown: 0, keys: [], announced: [], asked: [] });
const G = 'const w = globalThis.__status;';
const STUBS = {
  react: 'export const useEffect = (fn) => void fn(); export const useSyncExternalStore = () => {}; export const useRef = () => ({}); export const useMemo = (f) => f(); export const useState = (v) => [v, () => {}];',
  '@tauri-apps/api/core': `${G} export const invoke = async (cmd) => void (cmd === 'show_main_window' && w.shown++);`,
  // Over the wire, as Tauri sends it: JSON.
  '@tauri-apps/api/event': `${G} export const emit = async (event, payload) => { const p = payload === undefined ? undefined : JSON.parse(JSON.stringify(payload)); w.listeners.forEach((l) => l.event === event && l.fn({ payload: p })); };
    export const emitTo = (_label, event, payload) => emit(event, payload);
    export const listen = async (event, fn) => (w.listeners.push({ event, fn }), () => {});`,
  './queue': 'export const windowClosed = () => {}, adoptQueueChange = () => {}, noteTyped = () => {}, onQueueChange = () => () => {}, onThreadTyped = () => () => {};',
  './threadTabsStore': `${G} export const openTab = (key) => void (w.opened = key);`,
  // A thread that's a row by itself.
  './itemsNow': 'export const itemOf = (_s, a) => ({ lead: a, opens: a, threads: [a], asks: [] });',
};
const client = (who) => `${G} export const IS_WEB = false; export const isPreview = () => false; export const request = async (what, { id }) => void w.asked.push(['${who}', what, id]); export const statusChanged = (a, from) => void w.announced.push(['${who}', a.id, from, a.status]);`;
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    const who = /\?(main|thread)$/.exec(ctx.parentURL ?? '')?.[1];
    if (!who) return next(spec, ctx);
    if (spec === './client') return js(client(who));
    if (/^\.\/ownThread/.test(spec)) return js(`export const OWN_THREAD = ${who === 'thread' ? '"T1"' : 'null'}; export const WINDOW_LABEL = "${who === 'thread' ? 'thread-T1' : 'main'}"; export const OPENS_TO = "sessions"; export const daemonEvent = (n) => n;`);
    if (STUBS[spec]) return js(STUBS[spec]);
    if (!spec.startsWith('./')) return next(spec, ctx);
    const r = next(/\.ts$/.test(spec) ? spec : `${spec}.ts`, ctx);
    return { ...r, url: `${r.url.split('?')[0]}?${who}` };
  },
});
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = { hasFocus: () => false };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const load = async (who) => {
  const from = (file) => import(`../src/nebula/${file}.ts?${who}`);
  return { store: await from('store'), holds: await from('holds'), only: await from('mainOnly'), taps: await from('taps'), windows: await from('threadWindows'), items: await from('itemActions') };
};
const main = await load('main');
const thread = await load('thread');
main.taps.onAnyInput((session, data) => w.keys.push([session, data]));
main.windows.useThreadWindows();
thread.windows.followMainWindow();
thread.windows.useMainWindow();
await new Promise((r) => setTimeout(r));

const agent = (over) => ({ id: 'T1', name: 'Fix', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 100, alive: true, archived: false, worktree_id: 'W1', ...over });
/** The daemon's row reaches a window. */
const row = (win, a) => {
  const next = win.holds.held(a);
  win.store.setState((s) => ({ agents: { ...s.agents, [a.id]: next } }));
};
const both = (a) => (row(main, a), row(thread, a));
const status = (win, id = 'T1') => win.store.getState().agents[id].status;
/** The main window's watcher finds the wait is real (waitWatch.ts). */
const seen = (since) => {
  main.holds.waitSeen('T1', since);
  main.store.setState((s) => ({ agents: { ...s.agents, T1: { ...s.agents.T1, status: 'needs_feedback' } } }));
};

test("a Claude thread waiting on you says so in its own window, once the main one has seen it does", () => {
  both(agent({ status: 'needs_feedback', status_changed_at: 200 }));
  assert.equal(status(thread), 'running');
  seen(200);
  assert.equal(status(thread), 'needs_feedback');
  assert.deepEqual(w.announced.at(-1), ['thread', 'T1', 'running', 'needs_feedback']);
  // The daemon's row again, for something else: it still waits.
  row(thread, agent({ status: 'needs_feedback', status_changed_at: 200, name: 'Fix it' }));
  assert.equal(status(thread), 'needs_feedback');
});

test("a prompt answered in a thread's window is answered in the main one, and one asked after it shows", () => {
  thread.holds.promptAnswered(thread.store.getState().agents.T1);
  assert.equal(status(thread), 'running');
  assert.equal(status(main), 'running');
  // Asked again while the daemon has said nothing: the CLI's own report.
  main.store.setState((s) => ({ agents: { ...s.agents, T1: { ...s.agents.T1, status: 'needs_feedback' } } }));
  assert.equal(status(thread), 'needs_feedback');
  // The daemon's news, before the main window has said anything of it.
  row(thread, agent({ status: 'finished', status_changed_at: 300 }));
  assert.equal(status(thread), 'finished');
  row(main, agent({ status: 'finished', status_changed_at: 300 }));
  assert.equal(status(thread), 'finished');
});

test('a stalled turn, a usage limit and an interrupted turn show there as in the main window, and so does what they say', () => {
  both(agent({ kind: 'codex', status_changed_at: 400 }));
  main.store.setState((s) => ({ limits: { T1: { message: 'Hit your usage limit', since: 400 } }, agents: { ...s.agents, T1: { ...s.agents.T1, status: 'needs_feedback' } } }));
  assert.equal(status(thread), 'needs_feedback');
  assert.equal(thread.store.getState().limits.T1.message, 'Hit your usage limit');
  both(agent({ status_changed_at: 500 }));
  assert.deepEqual(thread.store.getState().limits, {});
  main.store.setState((s) => ({ stalls: { T1: { since: 500 } }, agents: { ...s.agents, T1: { ...s.agents.T1, status: 'finished' } } }));
  assert.equal(status(thread), 'finished');
});

test("a Codex thread's session found by the main window is the one its own window reads", () => {
  both(agent({ kind: 'codex', session_id: null, status_changed_at: 600 }));
  main.store.setState((s) => ({ agents: { ...s.agents, T1: { ...s.agents.T1, session_id: 'found' } } }));
  assert.equal(thread.store.getState().agents.T1.session_id, 'found');
  row(thread, agent({ kind: 'codex', session_id: null, status: 'finished', status_changed_at: 700 }));
  assert.equal(thread.store.getState().agents.T1.session_id, 'found');
});

test("Escape and Enter in a thread's window reach what watches for them, and what you type doesn't", () => {
  w.keys.length = 0;
  for (const data of ['a secret', '\x1b', 'yes\r', '\x1b[A']) thread.taps.inputTaps.forEach((t) => t({ Agent: 'T1' }, data));
  assert.deepEqual(w.keys, [[{ Agent: 'T1' }, '\x1b'], [{ Agent: 'T1' }, '\r']]);
});

test("a thread's window keeps its own look at its checkout, and has the others' from the main one", () => {
  thread.store.setState({ git: { W1: { ahead: 2 } } });
  main.store.setState({ git: { W1: { ahead: 1 }, W2: { ahead: 5 } } });
  assert.deepEqual(thread.store.getState().git, { W1: { ahead: 2 }, W2: { ahead: 5 } });
});

test('a dialog only the main window has opens there, with what it was asked for', () => {
  const opened = [];
  for (const [who, win] of Object.entries({ main, thread })) win.open = win.only.mainOnly('a dialog', (...args) => opened.push([who, ...args]));
  w.shown = 0;
  thread.open('P1');
  assert.deepEqual(opened, [['main', 'P1']]);
  assert.equal(w.shown, 1);
  main.open('P2');
  assert.deepEqual(opened.at(-1), ['main', 'P2']);
  assert.equal(w.shown, 1);
});

test('what App shows for others to open goes through mainOnly', () => {
  for (const [file, what] of [
    ['components/LeadDialog.tsx', /export const openLeadSettings = mainOnly\(/],
    ['components/Marks.tsx', /const askNewTask = mainOnly\(/],
    ['components/showInList.ts', /export const showInList = mainOnly\(/],
    ['nebula/moveThread.ts', /const askMove = mainOnly\(/],
  ])
    assert.match(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), what);
});

test("a pc thread's window settles on the project it's listed under, whichever machine's list is in first", () => {
  const mac = { id: 'mac1', name: 'shop', repo_path: '/Users/me/shop' };
  const pc = { id: 'pc1', name: 'shop', repo_path: '/home/me/shop' };
  const other = { id: 'mac2', name: 'web', repo_path: '/Users/me/web' };
  const its = { agents: { T1: agent() }, worktrees: { W1: { id: 'W1', project_id: 'pc1' } }, machineOf: { pc1: 'pc', W1: 'pc', T1: 'pc' } };
  const { getState, setState } = thread.store;
  const shown = [];
  w.listeners.push({ event: 'threads://show', fn: ({ payload }) => shown.push(payload) });
  // The pc's list, then the Mac's.
  setState({ ...its, projects: { pc1: pc }, selectedProject: null });
  assert.equal(getState().selectedProject, 'pc1');
  setState({ projects: { pc1: pc, mac1: mac, mac2: other } });
  assert.equal(getState().selectedProject, 'mac1');
  // The Mac's, whose first project was picked, then the pc's.
  setState({ agents: {}, worktrees: {}, machineOf: {}, projects: { mac2: other, mac1: mac }, selectedProject: 'mac2' });
  setState({ ...its, projects: { mac2: other, mac1: mac, pc1: pc } });
  assert.equal(getState().selectedProject, 'mac1');
  setState({ minute: 1 });
  assert.equal(getState().selectedProject, 'mac1');
  assert.deepEqual(shown, []);
});

test("archiving a thread from its own window leaves the main one where it is, with Undo there", async () => {
  const rows = { agents: { T1: agent(), T2: agent({ id: 'T2' }), T3: agent({ id: 'T3' }) }, worktrees: { W1: { id: 'W1', project_id: 'P1' } }, projects: { P1: { id: 'P1', name: 'shop', repo_path: '/shop' } }, machineOf: {} };
  for (const win of [main, thread]) win.store.setState({ ...rows, selectedProject: 'P1', selectedSession: { Agent: win === main ? 'T3' : 'T1' } });
  Object.assign(w, { asked: [], shown: 0, opened: null });
  await thread.items.archiveItem(thread.store.getState().agents.T1);
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(w.asked, [['main', 'ArchiveAgent', 'T1']]);
  assert.equal(w.shown, 0);
  assert.equal(w.opened, null);
  assert.deepEqual(main.store.getState().selectedSession, { Agent: 'T3' });
  assert.equal(main.store.getState().noticeAction.label, 'Undo');
  // Done and the other ways to put it away go through this.
  thread.items.moveOn();
  assert.deepEqual(thread.store.getState().selectedSession, { Agent: 'T1' });
  assert.equal(w.opened, null);
});
