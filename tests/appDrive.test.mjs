import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, findPlace, LATE_MS, mayMove, openAnswer, plainGo, readAct, readAsk } from '../src/nebula/appDrive.ts';
import { PAGES } from '../src/nebula/intent.ts';
import { HAND_ROWS, SETTINGS_TABS } from '../src/nebula/settingsRows.ts';

const thread = (id, name, projectName, o = {}) => ({ id, name, project: `p-${projectName}`, projectName, branch: 'main', machine: null, busy: false, needsYou: false, recentAt: 0, ...o });
const world = {
  projects: ['garden', 'storefront', 'blog'].map((name) => ({ id: `p-${name}`, name, machine: null })),
  threads: [
    thread('t-fix', 'Login fix', 'storefront', { recentAt: 4, machine: 'pc' }),
    thread('t-copy', 'Docs login copy', 'blog', { recentAt: 3 }),
    thread('t-wed', 'Wedding RSVP form', 'garden', { recentAt: 2, needsYou: true }),
    thread('t-gate', 'Garden gate', 'garden', { recentAt: 1, busy: true }),
  ],
  pages: PAGES,
  settingsTabs: SETTINGS_TABS,
  settings: HAND_ROWS,
  openThread: 't-gate',
};
const open = (what, name) => ({ ask: 'open', what, name });
const names = (what, name) => findPlace(what, name, world).fits.map((p) => p.name);
const going = (text) => plainGo(text, world)?.name ?? null;

test('one thread that fits is the one, by its name, its project or its id', () => {
  assert.deepEqual(names('thread', 'the wedding thread'), ['Wedding RSVP form']);
  assert.deepEqual(names('thread', 'storefront login'), ['Login fix']);
  assert.deepEqual(names('thread', 't-copy'), ['Docs login copy']);
  assert.deepEqual(names('project', 'garden'), ['garden']);
});

test('two that fit are both said, with their ids, and nothing opens', () => {
  const got = openAnswer(open('thread', 'login'), world, true);
  assert.equal(got.go, undefined);
  assert.equal(got.answer.err, '2 fit, so ask which, lettered: Login fix, in storefront · pc (id t-fix); Docs login copy, in blog (id t-copy)');
});

test('nothing by that name opens nothing, and says the closest', () => {
  const got = openAnswer(open('thread', 'checkout'), world, true);
  assert.equal(got.go, undefined);
  assert.match(got.answer.err, /^no thread here is called “checkout”/);
  assert.match(openAnswer(open('page', 'invoices'), world, true).answer.err, /Decisions/);
});

test('settings go by their page, a row and what they are about', () => {
  assert.deepEqual(findPlace('setting', 'leads', world).fits[0].to, { kind: 'settings', tab: 'Leads' });
  assert.deepEqual(findPlace('setting', 'settings for leads', world).fits[0].to, { kind: 'settings', tab: 'Leads' });
  assert.equal(findPlace('setting', 'color-theme', world).fits[0].to.row, 'color-theme');
  assert.deepEqual(findPlace('setting', '', world).fits[0].to, { kind: 'settings' });
});

test('plain words with one thing they can mean go there at once', () => {
  assert.equal(going('Open the wedding thread.'), 'Wedding RSVP form');
  assert.equal(going('open settings for leads'), 'Settings › Leads');
  assert.equal(going("show me what's waiting"), 'Threads › Needs you');
  assert.equal(going('take me to garden'), 'garden');
  assert.equal(going('please go to decisions'), 'Decisions');
});

test('anything else is for the assistant', () => {
  for (const said of [
    'open the login thread',
    "what's waiting",
    'open the wedding thread and tell it to ship',
    'open',
    'show me how the login works',
    'archive the wedding thread',
    'tell the wedding thread to open settings',
    'open the settings that make agents ask me first',
    'open the wedding thread\nand the docs one',
  ])
    assert.equal(going(said), null, said);
});

test('words that only begin a name, or ask for something new, are for the assistant', () => {
  const w = { ...world, threads: [thread('p', 'Preview fix', 'garden'), thread('s', 'Summary emails', 'garden')] };
  for (const said of ['open a PR', 'open PR', 'show me a summary', 'show me some summary emails', 'open a new thread', 'open sum']) assert.equal(plainGo(said, w), null, said);
  assert.equal(plainGo('open the summary emails', w)?.name, 'Summary emails');
  assert.equal(plainGo('open the preview thread', w)?.name, 'Preview fix');
  // The assistant, asked by name, may still be loose.
  assert.deepEqual(findPlace('thread', 'prev', w).fits.map((p) => p.name), ['Preview fix']);
});

test('the screen moves only for a fresh message, untouched since, on the screen it was sent from', () => {
  const wrote = { at: 1_000, screen: 'home' };
  const now = { at: 5_000, touchedAt: 1_000, screen: 'home' };
  assert.equal(mayMove(wrote, now), true);
  assert.equal(mayMove(null, now), false);
  assert.equal(mayMove(wrote, { ...now, touchedAt: 1_001 }), false);
  assert.equal(mayMove(wrote, { ...now, screen: 'inbox' }), false);
  // One that waited for pc, or behind a long turn.
  assert.equal(mayMove(wrote, { ...now, at: 1_001 + LATE_MS }), false);
});

test('a screen that may not move leaves a button, and the assistant is told so', () => {
  const got = openAnswer(open('thread', 'wedding'), world, false);
  assert.equal(got.go, undefined);
  assert.equal(got.button.to.id, 't-wed');
  assert.match(got.answer.ok, /^The screen stayed where it was/);
  assert.equal(openAnswer(open('thread', 'wedding'), world, true).answer.ok, 'Opened Wedding RSVP form, in garden.');
});

test('state has what waits as Decisions has it, a question in a reply and a prompt alike', () => {
  const agent = (id) => world.threads.find((t) => t.id === id);
  const ask = (n, text, o = {}) => ({ n, text, options: [{ letter: 'A', label: 'today' }, { letter: 'B', label: '**Monday**' }], ...o });
  const waiting = [
    { w: { agent: agent('t-wed'), prompt: false, card: { asks: [ask(1, 'Old?', { superseded: true }), ask(2, 'Ship   today?')], asksNote: '' } }, project: 'garden', machine: null },
    { w: { agent: agent('t-fix'), prompt: true, card: null }, project: 'storefront', machine: 'pc' },
  ];
  const got = appState({ screen: 'Home', world, waiting, prs: [] });
  assert.deepEqual(got.waiting, [
    { id: 't-wed', thread: 'Wedding RSVP form', project: 'garden', asks: [{ n: 2, question: 'Ship today?', options: [{ letter: 'A', label: 'today' }, { letter: 'B', label: 'Monday' }] }] },
    { id: 't-fix', thread: 'Login fix', project: 'storefront', machine: 'pc', asks: 'a prompt in its terminal' },
  ]);
  assert.deepEqual(got.screen, { showing: 'Home', openThread: { id: 't-gate', name: 'Garden gate', project: 'garden' } });
  assert.deepEqual(got.threads.map((t) => t.state), ['needs you', 'not working', 'not working', 'working']);
  assert.equal(appState({ screen: 'Home', world, waiting: null, prs: [] }).waiting, 'still being read');
});

test('an ask this app does not know is left alone', () => {
  assert.deepEqual(readAsk({ id: 1, ask: { ask: 'open', what: 'thread', name: 'x' } }), { id: 1, ask: open('thread', 'x') });
  for (const bad of [null, {}, { id: 1 }, { id: 1, ask: { ask: 'merge' } }, { id: 1, ask: { ask: 'open', what: 'branch', name: 'x' } }]) assert.equal(readAsk(bad), null);
});

test('what it writes to a thread is read with its Undo, then how it went, and nothing else is', () => {
  const act = { id: 3, line: 'Telling Login fix: 2 A', ms: 5000 };
  assert.deepEqual(readAct({ act }), { act });
  assert.deepEqual(readAct({ acted: { id: 3, line: 'Sent', ok: true } }), { acted: { id: 3, line: 'Sent', ok: true } });
  for (const bad of [null, {}, { id: 1, ask: { ask: 'state' } }, { act: { id: 'x', line: 'a', ms: 1 } }, { act: { id: 1, line: 'a' } }]) assert.equal(readAct(bad), null);
  // An app from before it takes neither for an ask.
  assert.equal(readAsk({ act }), null);
});
