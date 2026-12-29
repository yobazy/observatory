// A thread's label on the Mac, as its row and header say it, from the app's
// own list of decisions, its limits and its queue (standingNow.ts), bundled
// with Tauri and React stubbed. What each test does is what the app hears:
// the thread's log, its status, its machine's word on a limit.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { rolldown } from 'rolldown';
import { agent, project, worktree } from './hubFixtures.mjs';

const MIN = 60_000;
const T0 = Date.now();
const dir = mkdtempSync(join(tmpdir(), 'thread-label-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const none = () => {};
const el = () => ({ style: { setProperty: none }, dataset: {}, classList: { add: none, remove: none, toggle: none }, setAttribute: none, appendChild: none, addEventListener: none, querySelector: () => null, querySelectorAll: () => [] });
const kept = new Map();
let logs = {};
// Nor does the run wait for the app's long timers.
const real = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => {
  const t = real(f, ms, ...a);
  if (ms > 5_000) t.unref();
  return t;
};
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: none,
  removeEventListener: none,
  // The app's polls: nothing here waits for one.
  setInterval: () => 0,
  localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener: none }),
  location: { search: '', href: 'http://x/', hash: '' },
  document: { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, hidden: false, hasFocus: () => true },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: none,
    invoke: async (cmd, args) => (cmd === 'thread_transcript' ? { entries: logs[args.session.replace(/^s-/, '')] ?? [], dropped: 0, turnEndedAt: null } : null),
  },
});
const src = resolve(import.meta.dirname, '../src');
const from = [
  ['nebula/standingNow', 'standingNow, speaker, threadLabel, labelTone, useStandings'],
  ['nebula/decisions', 'useWaiting, recheck, keepPutAway'],
  ['nebula/laterStore', 'putOff'],
  ['nebula/healthLoad', 'hear'],
  ['nebula/store', 'setState, getState'],
  ['nebula/statusShape', 'stateWord'],
  ['nebula/itemsNow', 'itemOf'],
];
from.push(['components/StateWord.tsx', 'StateWord'], ['components/SideThreadRow.tsx', 'SideThreadRow'], ['components/ChatsList.tsx', 'ChatRows'], ['components/ActiveGroup.tsx', 'ActiveGroup'], ['components/InboxFeed.tsx', 'InboxFeed']);
writeFileSync(join(dir, 'entry.ts'), from.map(([f, names]) => `export { ${names} } from ${JSON.stringify(join(src, f.endsWith('.tsx') ? f : `${f}.ts`))};`).join('\n'));
const react = JSON.stringify(resolve('node_modules/react/index.js'));
writeFileSync(join(dir, 'react.mjs'), `export * from ${react};\nimport React from ${react};\nexport default React;\nexport const useEffect = (f) => void (globalThis.still || f());\nexport const useSyncExternalStore = (sub, read) => {
  let was = read();
  sub(() => {
    const is = read();
    if (is !== was) globalThis.drawn.push(typeof is);
    was = is;
  });
  return was;
};`);
const { output } = await (
  await rolldown({
    input: join(dir, 'entry.ts'),
    platform: 'node',
    // The one react-dom draws with, so its hooks work.
    external: [resolve('node_modules/react/index.js')],
    logLevel: 'silent',
    // Vite's own imports (a worker, a file's text) have nothing to do here.
    plugins: [{ name: 'worker', resolveId: (id) => (/\?(worker|raw|url)/.test(id) ? '\0worker' : null), load: (id) => (id === '\0worker' ? 'export default class {}' : null) }],
    resolve: { alias: { react: join(dir, 'react.mjs') } },
    moduleTypes: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl' },
    transform: { define: { 'import.meta.env.DEV': 'false', 'import.meta.env.VITE_OBSERVATORY_CHANNEL': 'undefined', 'import.meta.env.MODE': '"test"' } },
  })
).generate({ format: 'esm', codeSplitting: false });
writeFileSync(join(dir, 'app.mjs'), output[0].code);
// What was drawn again, by what it read: the list of decisions, or the
// limits' own clock (a string).
globalThis.drawn = [];
const mac = await import(pathToFileURL(join(dir, 'app.mjs')).href);
// From here the app's waits run on a clock the tests move, so none hangs on how
// busy the machine is.
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
/** `ms` on, a little at a time: what's read on the way has come back before the next bit. */
const later = async (ms) => {
  for (let gone = 0; gone < ms; gone += 10) {
    mock.timers.tick(10);
    await new Promise((r) => setImmediate(r));
  }
};

const CARD = '**Done.**\n\n**Needs you**\n1. Ship it?  A today · B Monday\n\n🟠 Keep open: waiting on you';
const said = (...pairs) => pairs.map(([kind, text], i) => ({ n: i, kind, text, at: (T0 - (pairs.length - i) * MIN) / 1000 }));
const ASKED = said(['you', 'go'], ['claude', CARD]);
const now = (id) => mac.getState().agents[id];
/** Its label as the header has it, and its word as the row does. */
const label = (id) => {
  const a = now(id);
  const row = mac.stateWord(a, { reason: null, pr: null, standing: mac.standingNow(a) }).text;
  return row === mac.threadLabel(a) ? row : `${row} / ${mac.threadLabel(a)}`;
};
const put = (id, over) => mac.setState((s) => ({ agents: { ...s.agents, [id]: { ...s.agents[id], ...over } } }));
async function until(ok, what) {
  for (let i = 0; i < 400 && !ok(); i++) await later(10);
  assert.ok(ok(), what);
}
const listed = (id) => !!mac.useWaiting()?.some((w) => w.agent.id === id);
/** One thread, with its log, as the app has it once it's been read. */
async function open(id, log, over = {}, more = {}) {
  logs = { [id]: log };
  mac.setState({ loaded: true, link: { state: 'connected' }, queue: {}, limits: {}, machineOf: {}, projects: { p1: project('p1', 'shop') }, worktrees: { w1: worktree('w1', 'p1', 'fix') }, agents: { [id]: agent(id, 'w1', { status_changed_at: T0 - MIN, ...over }) }, ...more });
  mac.useStandings();
}

test('a question answered in the app or on the phone: Needs you, then Working, then Done', async () => {
  await open('a1', ASKED);
  await until(() => listed('a1'), 'the question is listed');
  assert.equal(label('a1'), 'Needs you');
  assert.equal(mac.labelTone(now('a1')), 'needs_feedback');
  put('a1', { status: 'running', status_changed_at: T0 });
  assert.equal(label('a1'), 'Working');
  logs.a1 = [...ASKED, ...said(['you', '1 A']), ...said(['claude', 'Shipped.'])].map((e, n) => ({ ...e, n }));
  put('a1', { status: 'finished', status_changed_at: T0 + 1 });
  await until(() => !listed('a1'), 'the question is off the list');
  assert.equal(label('a1'), 'Done');
});

test('a question answered in the terminal, by a turn too quick to show, is dropped once the log is read', async () => {
  await open('a2', ASKED);
  await until(() => listed('a2'), 'the question is listed');
  logs.a2 = [...ASKED, ...said(['you', '1 A']), ...said(['claude', 'Shipped.'])].map((e, n) => ({ ...e, n }));
  globalThis.drawn = [];
  mac.recheck(['a2']);
  await until(() => !listed('a2'), 'the question is off the list');
  assert.equal(label('a2'), 'Done');
  assert.ok(globalThis.drawn.length, 'the label is drawn again by itself');
});

test('put off with Later it still needs you; put away it does not', async () => {
  await open('a3', ASKED);
  await until(() => listed('a3'), 'the question is listed');
  mac.putOff('a3:1', '2099-01-01', 'a3');
  assert.equal(label('a3'), 'Needs you');
  mac.keepPutAway('a3', 1);
  await until(() => !listed('a3'), 'the question is put away');
  assert.equal(label('a3'), 'Done');
});

test('working again with an old question still open says Working, and needs you again if that is how it ends', async () => {
  await open('a4', ASKED);
  await until(() => listed('a4'), 'the question is listed');
  put('a4', { status: 'running', status_changed_at: T0 });
  assert.equal(label('a4'), 'Working');
  put('a4', { status: 'finished', status_changed_at: T0 + 1 });
  await until(() => listed('a4'), 'still open');
  assert.equal(label('a4'), 'Needs you');
});

const LIMIT = "You've hit your session limit";
const health = (id, limit, cont) => ({ agent: id, context: null, compactions: [], continue: cont ?? null, limit, noCompact: false, noContinue: false });
const hear = async (h) => {
  mac.hear(h);
  await later(150);
};
const cont = (over) => ({ stopAt: T0 - MIN, text: LIMIT, resetAt: Date.now() + 300, at: Date.now() + MIN, state: 'scheduled', fullAt: T0, ...over });
const atLimit = { at: T0 - MIN, text: LIMIT, full: true, until: null, menu: false, odd: null };

test('a limit that continues by itself: Limit reached until it is working again, and never Done between', async () => {
  await open('a5', said(['you', 'go'], ['claude', LIMIT]));
  await hear(health('a5', atLimit, cont()));
  assert.equal(label('a5'), 'Limit reached');
  await later(400);
  assert.equal(label('a5'), 'Limit reached', 'reset, its continue still to go');
  await hear(health('a5', atLimit, cont({ state: 'sent', sentAt: Date.now() })));
  assert.equal(label('a5'), 'Limit reached', 'sent, not taken up yet');
  put('a5', { status: 'running', status_changed_at: Date.now() });
  await hear(health('a5', null, cont({ state: 'sent', sentAt: Date.now() })));
  assert.equal(label('a5'), 'Working');
});

test('a limit nothing continues lets go as it resets, with nothing else happening', async () => {
  await open('a6', said(['you', 'go'], ['claude', LIMIT]));
  await hear(health('a6', atLimit, cont({ state: 'skipped', resetAt: Date.now() + 600 })));
  assert.equal(label('a6'), 'Limit reached');
  globalThis.drawn = [];
  await until(() => globalThis.drawn.includes('string'), 'drawn again at the reset');
  assert.equal(label('a6'), 'Done');
});

test('a thread on a machine that is away still needs you while Decisions lists it, and one cut off here says Offline', async () => {
  await open('a7', ASKED, {}, { machineOf: { a7: 'pc' } });
  await until(() => listed('a7'), 'the question is listed');
  assert.equal(label('a7'), 'Needs you');
  // Its rows stay as they were last seen: only this Mac's own are cut off.
  mac.setState({ machineOf: {} });
  put('a7', { status: 'disconnected' });
  assert.equal(label('a7'), 'Offline');
});

test('an older machine tells of a limit by its continue alone', async () => {
  await open('a8', said(['you', 'go'], ['claude', LIMIT]));
  await hear(health('a8', undefined, cont()));
  assert.equal(label('a8'), 'Limit reached');
  await hear(health('a8', undefined, null));
  assert.equal(label('a8'), 'Done');
});

test('one nebula still has at work says its limit at once, and Working after a turn begun since', async () => {
  await open('a9', said(['you', 'go'], ['claude', LIMIT]), { status: 'running', status_changed_at: T0 - 2 * MIN });
  assert.equal(label('a9'), 'Working');
  await hear(health('a9', atLimit, cont()));
  assert.equal(label('a9'), 'Limit reached');
  put('a9', { status_changed_at: T0 });
  assert.equal(label('a9'), 'Working');
});

const text = (el) => renderToStaticMarkup(el).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

test("the row beside a builder's question says Needs you, though its reviewer is at a limit", async () => {
  await open('b1', ASKED);
  mac.setState((s) => ({ agents: { ...s.agents, r1: agent('r1', 'w1', { status: 'needs_feedback', status_changed_at: T0 - MIN }) } }));
  await until(() => listed('b1'), 'the question is listed');
  await hear(health('r1', atLimit, cont()));
  const [b, r] = [now('b1'), now('r1')];
  const item = { ...mac.itemOf(mac.getState(), b), threads: [b, r], reviewers: [r], speaks: r };
  assert.equal(label('r1'), 'Limit reached');
  const row = text(createElement(mac.SideThreadRow, { agent: b, item, asks: 'Ship it?' }));
  assert.match(row, /Needs you · Ship it\?/);
  assert.doesNotMatch(row, /Limit reached/);
  assert.equal(mac.speaker(item).id, 'b1');
});

test('a finished chat with a question open says so on its row, and nothing once that is put away', async () => {
  await open('c1', ASKED);
  await until(() => listed('c1'), 'the question is listed');
  const row = () => text(createElement(mac.ChatRows, { chats: [now('c1')] }));
  assert.match(row(), /Needs you/);
  assert.match(text(createElement(mac.StateWord, { agent: now('c1') })), /Needs you/);
  mac.keepPutAway('c1', 1);
  await until(() => !listed('c1'), 'the question is put away');
  assert.doesNotMatch(row(), /Needs you|Done/);
});

test('the Active group counts a finished thread whose question is open, folded or not', async (t) => {
  await open('g1', ASKED, {}, { prefs: { activeThreads: { g1: T0 } } });
  await until(() => listed('g1'), 'the question is listed');
  // Drawn as a page is before its effects run: one that sets state would draw for ever here.
  globalThis.still = true;
  t.after(() => (globalThis.still = false));
  const group = () => text(createElement(mac.ActiveGroup, { onMenu: none }));
  kept.set('observatory.sidebar.activeFolded', '0');
  assert.match(group(), /Needs you/);
  assert.doesNotMatch(group(), /waiting/);
  kept.set('observatory.sidebar.activeFolded', '1');
  assert.match(group(), /1 waiting/);
  mac.keepPutAway('g1', 1);
  await until(() => !listed('g1'), 'the question is put away');
  assert.doesNotMatch(group(), /waiting|Needs you/);
});

test("in the Active group, a reviewer's prompt says Needs you beside it, though its builder is at a limit", async () => {
  await open('b2', said(['you', 'go'], ['claude', LIMIT]), {}, { prefs: { activeThreads: { b2: T0 } } });
  await hear(health('b2', atLimit, cont()));
  mac.setState((s) => ({ agents: { ...s.agents, r2: agent('r2', 'w1', { status: 'needs_feedback', status_changed_at: T0 - MIN }) } }));
  const [b, r] = [now('b2'), now('r2')];
  const item = { ...mac.itemOf(mac.getState(), b), threads: [b, r], reviewers: [r], speaks: r };
  const row = text(createElement(mac.SideThreadRow, { agent: b, item, asker: r, asks: 'Run it?' }));
  assert.match(row, /Needs you · Run it\?/);
  assert.doesNotMatch(row, /Limit reached/);
});

test('the Inbox keeps a question you have read until it is answered, put off or put away', async (t) => {
  await open('i1', ASKED, { unseen: false }, { prefs: {} });
  await until(() => listed('i1'), 'the question is listed');
  globalThis.still = true;
  t.after(() => (globalThis.still = false));
  const inbox = () => text(createElement(mac.InboxFeed, { onMenu: none }));
  assert.match(inbox(), /Asking you 1 Answer one by one .*Ship it\?/);
  put('i1', { status: 'running' });
  assert.doesNotMatch(inbox(), /Asking you/, 'at work again, it goes at once');
  put('i1', { status: 'finished' });
  mac.putOff('i1:1', '2099-01-01', 'i1');
  assert.doesNotMatch(inbox(), /Asking you/);
  assert.match(inbox(), /Later · 1/);
  mac.keepPutAway('i1', 1);
  await until(() => !listed('i1'), 'the question is put away');
  assert.doesNotMatch(inbox(), /Asking you|Later/);
});

test('in the Inbox, what is marked active is listed above but still among the cards', async (t) => {
  await open('i2', ASKED, {}, { prefs: { activeThreads: { i2: T0 } } });
  mac.setState((s) => ({ agents: { ...s.agents, i3: agent('i3', 'w2', { status: 'needs_feedback', status_changed_at: T0 - MIN }) }, worktrees: { ...s.worktrees, w2: worktree('w2', 'p1', 'other') } }));
  await until(() => listed('i2') && listed('i3'), 'both are listed');
  globalThis.still = true;
  t.after(() => (globalThis.still = false));
  const inbox = text(createElement(mac.InboxFeed, { onMenu: none }));
  assert.match(inbox, /Asking you 1 Answer all 2 one by one/);
  assert.doesNotMatch(inbox, /Ship it/);
});
