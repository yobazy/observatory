import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIntent, checkAnswer, confirmStep, cleanSaid, PAGES } from '../src/nebula/intent.ts';
import { runAction } from '../src/nebula/intentRun.ts';
import { SETTINGS_TABS } from '../src/nebula/settingsRows.ts';

const thread = (id, name, project, projectName, o = {}) => ({
  id,
  name,
  project,
  projectName,
  branch: 'main',
  machine: null,
  busy: false,
  needsYou: false,
  recentAt: 0,
  ...o,
});

/** Projects garden, plantwise and blog; Old docs (in garden) is open. */
const world = {
  projects: [
    { id: 'p-garden', name: 'garden', machine: null },
    { id: 'p-plantwise', name: 'plantwise', machine: null },
    { id: 'p-blog', name: 'blog', machine: null },
  ],
  threads: [
    thread('t-fix', 'Login fix', 'p-plantwise', 'plantwise', { recentAt: 4 }),
    thread('t-copy', 'Login copy', 'p-blog', 'blog', { recentAt: 3 }),
    thread('t-redesign', 'Blog redesign', 'p-blog', 'blog', { recentAt: 2 }),
    thread('t-docs', 'Old docs', 'p-garden', 'garden', { recentAt: 1 }),
  ],
  pages: PAGES,
  settingsTabs: SETTINGS_TABS,
  settings: [
    { id: 'notify-sound', tab: 'Notifications', label: 'Sound when a thread needs you' },
    { id: 'theme', tab: 'Appearance', label: 'Theme', keywords: ['dark mode'] },
  ],
  openThread: 't-docs',
};

const page = (id) => PAGES.find((p) => p.id === id);

test('"open the plantwise login thread" opens Login fix', () => {
  assert.deepEqual(parseIntent('open the plantwise login thread', world), {
    kind: 'do',
    action: { kind: 'navigate', to: { kind: 'thread', id: 't-fix', name: 'Login fix' } },
    line: 'Open Login fix · plantwise',
    confirm: false,
  });
});

test('"Go to garden." opens the project garden', () => {
  assert.deepEqual(parseIntent('Go to garden.', world), {
    kind: 'do',
    action: { kind: 'navigate', to: { kind: 'project', id: 'p-garden', name: 'garden' } },
    line: 'Open garden',
    confirm: false,
  });
});

test('"go to settings notifications" opens Settings on Notifications', () => {
  assert.deepEqual(parseIntent('go to settings notifications', world), {
    kind: 'do',
    action: { kind: 'navigate', to: { kind: 'settings', tab: 'Notifications' } },
    line: 'Open Settings › Notifications',
    confirm: false,
  });
});

test('"settings" with words that name no tab opens the best entry by Settings\' search', () => {
  const got = parseIntent('open settings dark mode', world);
  assert.deepEqual(got.action, { kind: 'navigate', to: { kind: 'settings', tab: 'Appearance', row: 'theme' } });
  assert.equal(got.line, 'Open Settings › Appearance › Theme');
});

test('"show what needs me" opens Threads on Needs you', () => {
  const got = parseIntent('show what needs me', world);
  assert.equal(got.kind, 'do');
  assert.deepEqual(got.action, { kind: 'navigate', to: { kind: 'page', page: page('needs') } });
  assert.deepEqual(got.action.to.page.go, { threads: 'needs' });
  assert.equal(got.line, 'Open Threads › Needs you');
});

test('"Open the matrix." opens the matrix', () => {
  const got = parseIntent('Open the matrix.', world);
  assert.deepEqual(got.action, { kind: 'navigate', to: { kind: 'page', page: page('matrix') } });
  assert.deepEqual(got.action.to.page.go, { view: 'matrix' });
  assert.equal(got.line, 'Open Matrix');
});

test('"start a task in garden to fix the login redirect" starts one in garden with that brief', () => {
  assert.deepEqual(parseIntent('start a task in garden to fix the login redirect', world), {
    kind: 'do',
    action: { kind: 'startTask', project: 'p-garden', projectName: 'garden', brief: 'fix the login redirect' },
    line: 'Start “fix the login redirect” in garden',
    confirm: false,
  });
  assert.equal(parseIntent('New task in blog: tidy the footer', world).action.brief, 'tidy the footer');
});

test('"tell the blog thread to run the tests" sends "run the tests" to Blog redesign', () => {
  assert.deepEqual(parseIntent('tell the blog thread to run the tests', world), {
    kind: 'do',
    action: { kind: 'sendToThread', thread: 't-redesign', threadName: 'Blog redesign', text: 'run the tests', busy: false },
    line: 'Tell Blog redesign: run the tests',
    confirm: false,
  });
});

test('a message to a busy thread says it queues', () => {
  const busy = { ...world, threads: world.threads.map((t) => (t.id === 't-redesign' ? { ...t, busy: true } : t)) };
  assert.equal(parseIntent('tell the blog thread to run the tests', busy).line, 'Queue for Blog redesign: run the tests');
});

test('a thread called "Go to page" is told, split after its whole name', () => {
  const w = { ...world, threads: [...world.threads, thread('t-go', 'Go to page', 'p-blog', 'blog')] };
  const got = parseIntent('tell go to page to add a back link', w);
  assert.deepEqual(got.action, { kind: 'sendToThread', thread: 't-go', threadName: 'Go to page', text: 'add a back link', busy: false });
});

test('"mark this done" marks the open thread, Old docs, done', () => {
  assert.deepEqual(parseIntent('mark this done', world), {
    kind: 'do',
    action: { kind: 'markDone', thread: 't-docs', threadName: 'Old docs' },
    line: 'Mark Old docs done',
    confirm: false,
  });
});

test('"archive the old docs thread" archives Old docs, after a confirm', () => {
  assert.deepEqual(parseIntent('archive the old docs thread', world), {
    kind: 'do',
    action: { kind: 'archive', thread: 't-docs', threadName: 'Old docs' },
    line: 'Archive Old docs · ↩ twice',
    confirm: true,
  });
});

test('"answer two A" and "Pick B." answer the open thread\'s decision', () => {
  assert.deepEqual(parseIntent('answer two A', world).action, {
    kind: 'answerDecision',
    thread: 't-docs',
    threadName: 'Old docs',
    answers: [{ n: 2, letter: 'A' }],
  });
  assert.deepEqual(parseIntent('Pick B.', world).action.answers, [{ n: null, letter: 'B' }]);
  assert.deepEqual(parseIntent('answer 2 A, 3 B', world).action.answers, [
    { n: 2, letter: 'A' },
    { n: 3, letter: 'B' },
  ]);
});

test('"open login" offers Login fix and Login copy to pick from', () => {
  const got = parseIntent('open login', world);
  assert.equal(got.kind, 'pick');
  assert.deepEqual(
    got.options.map((o) => [o.action.to.id, o.line]),
    [
      ['t-fix', 'Open Login fix · plantwise'],
      ['t-copy', 'Open Login copy · blog'],
    ],
  );
});

test('"garden" is no command, and "open zzz" says nothing matches', () => {
  assert.deepEqual(parseIntent('garden', world), { kind: 'none' });
  assert.deepEqual(parseIntent('open zzz', world), { kind: 'missing', line: 'No project or thread matches “zzz”.' });
});

test('"this" with no thread open says so', () => {
  const closed = { ...world, openThread: null };
  assert.deepEqual(parseIntent('mark this done', closed), { kind: 'missing', line: 'No thread is open' });
  assert.deepEqual(parseIntent('pick B', closed), { kind: 'missing', line: 'No thread is open' });
});

test('the same name on two machines adds the machine to each candidate', () => {
  const w = { ...world, projects: [...world.projects, { id: 'p-garden-pc', name: 'garden', machine: 'pc' }] };
  const got = parseIntent('go to garden', w);
  assert.equal(got.kind, 'pick');
  assert.deepEqual(
    got.options.map((o) => o.line),
    ['Open garden · this Mac', 'Open garden · pc'],
  );
});

test('dictation around the words is read through: please, hey, a comma after the verb', () => {
  assert.equal(cleanSaid('Hey, can you please open the matrix?'), 'open the matrix');
  assert.equal(parseIntent('Please, open, the matrix!', world).line, 'Open Matrix');
});

// ---- Answering against the decision as it is now ----

/** Old docs asks 1 (A, B) and 2 (A, B, C). */
const asks = [
  { n: 1, options: [{ letter: 'A', label: 'Ship today' }, { letter: 'B', label: 'Monday' }] },
  { n: 2, options: [{ letter: 'A', label: 'Squash' }, { letter: 'B', label: 'Rebase' }, { letter: 'C', label: 'Merge' }] },
];

/** The app as runAction sees it, with a fake send. */
function app({ asking = { asks, card: 'card' } } = {}) {
  const sent = [];
  const answered = [];
  const deps = {
    openProject: () => {},
    openThread: () => {},
    openPage: () => {},
    openSettings: () => {},
    startTask: async () => ({ agentId: null, note: '' }),
    thread: (id) => world.threads.find((t) => t.id === id) ?? null,
    send: async (id, text) => {
      sent.push([id, text]);
      return 'sent';
    },
    markDone: async () => true,
    archive: async () => {},
    asking: async () => asking,
    answered: (id, got, picks) => answered.push([id, got.card, picks]),
  };
  return { deps, sent, answered };
}

test('"answer 2 C" sends "2 C" and names the option on its row', async () => {
  const action = parseIntent('answer 2 C', world).action;
  assert.deepEqual(checkAnswer(action, asks), { ok: true, picks: { 2: 'C' }, line: 'Answer Old docs: 2 C · Merge' });
  const { deps, sent, answered } = app();
  assert.deepEqual(await runAction(action, deps), { ok: true, note: 'Answered Old docs: 2 C' });
  assert.deepEqual(sent, [['t-docs', '2 C']]);
  assert.deepEqual(answered, [['t-docs', 'card', { 2: 'C' }]]);
});

test('"pick C" with two decisions open can\'t run, and asks which decision', async () => {
  const action = parseIntent('pick C', world).action;
  assert.deepEqual(checkAnswer(action, asks), { ok: false, line: 'Which decision? Old docs asks 1 and 2: say “answer 1 C”.' });
  const { deps, sent } = app();
  assert.equal((await runAction(action, deps)).ok, false);
  assert.deepEqual(sent, []);
});

test('"answer 1 C" can\'t run, and says 1 has A and B', async () => {
  const action = parseIntent('answer 1 C', world).action;
  assert.deepEqual(checkAnswer(action, asks), { ok: false, line: 'Decision 1 has A and B, not C.' });
  const { deps, sent } = app();
  assert.deepEqual(await runAction(action, deps), { ok: false, note: 'Decision 1 has A and B, not C.' });
  assert.deepEqual(sent, []);
});

test('a bare letter goes to the only decision open', () => {
  const action = parseIntent('pick B', world).action;
  assert.deepEqual(checkAnswer(action, asks.slice(0, 1)), { ok: true, picks: { 1: 'B' }, line: 'Answer Old docs: 1 B · Monday' });
});

test('an answer to a thread asking nothing now sends nothing', async () => {
  const action = parseIntent('answer 2 A', world).action;
  const { deps, sent } = app({ asking: null });
  assert.deepEqual(await runAction(action, deps), { ok: false, note: "Old docs isn't asking anything now." });
  assert.deepEqual(sent, []);
});

test('telling a thread sends through the queue and says what went', async () => {
  const { deps, sent } = app();
  const got = await runAction(parseIntent('tell the blog thread to run the tests', world).action, deps);
  assert.deepEqual(got, { ok: true, note: 'Told Blog redesign: run the tests' });
  assert.deepEqual(sent, [['t-redesign', 'run the tests']]);
});

test('a thread gone since the row showed is not acted on', async () => {
  const { deps, sent } = app();
  deps.thread = () => null;
  const got = await runAction(parseIntent('tell the blog thread to run the tests', world).action, deps);
  assert.deepEqual(got, { ok: false, note: 'Blog redesign is gone' });
  assert.deepEqual(sent, []);
});

// ---- Confirm ----

test('an archive row runs on the second Enter, not the first, and typing between resets it', () => {
  let s = confirmStep(false, 'enter', true);
  assert.deepEqual(s, { armed: true, run: false, handled: true });
  s = confirmStep(s.armed, 'enter', true);
  assert.deepEqual(s, { armed: false, run: true, handled: true });

  s = confirmStep(false, 'enter', true);
  s = confirmStep(s.armed, 'type', true);
  assert.equal(s.armed, false);
  s = confirmStep(s.armed, 'enter', true);
  assert.deepEqual(s, { armed: true, run: false, handled: true });
});

test('Esc on an armed row disarms it and keeps ⌘K open; on any other row it doesn\'t take Esc', () => {
  assert.deepEqual(confirmStep(true, 'escape', true), { armed: false, run: false, handled: true });
  assert.deepEqual(confirmStep(false, 'escape', true), { armed: false, run: false, handled: false });
});

test('a row that doesn\'t confirm runs on the first Enter', () => {
  assert.deepEqual(confirmStep(false, 'enter', false), { armed: false, run: true, handled: true });
});
