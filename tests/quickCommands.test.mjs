import test from 'node:test';
import assert from 'node:assert/strict';
import {
  finishQuick,
  moveQuick,
  newQuickId,
  quickCommands,
  quickDetail,
  quickFor,
  quickRoute,
  removeQuick,
  upsertQuick,
} from '../src/nebula/quickCommands.ts';

const ids = (list) => list.map((c) => c.id);

// ---- storage ----

test('nothing saved reads as the two examples, and an emptied list stays empty', () => {
  const seeds = quickCommands({});
  assert.deepEqual(seeds, [
    { id: 'seed-tests', name: 'Run the tests and fix what fails', kind: 'prompt', text: 'Run the tests and fix what fails.' },
    { id: 'seed-git-status', name: 'Git status', kind: 'prompt', text: '! git status' },
  ]);
  // Deleting both examples saves [], which must not bring them back.
  assert.deepEqual(quickCommands({ quickCommands: removeQuick(removeQuick(seeds, 'seed-tests'), 'seed-git-status') }), []);
  // The examples handed out are copies: editing one doesn't change the next read.
  seeds[0].name = 'changed';
  assert.equal(quickCommands({}).at(0).name, 'Run the tests and fix what fails');
});

test('a hand-edited list keeps what it can read and drops the rest', () => {
  const read = quickCommands({
    quickCommands: [
      null,
      'npm test',
      ['x'],
      { id: 'empty', name: 'Nothing', kind: 'prompt', text: '   ' },
      { id: 'a', name: '  Tests  ', kind: 'prompt', text: 'run the tests\n\n', project: '/repo/a' },
      { id: 'a', name: 'Twin', kind: 'terminal', text: 'ls', enter: false },
      { text: 'npm run lint -- --fix', kind: 'terminal' },
      { id: 'b', kind: 'bogus', text: 'hello', project: '  ' },
    ],
  });
  assert.deepEqual(read, [
    { id: 'a', name: 'Tests', kind: 'prompt', text: 'run the tests', project: '/repo/a' },
    { id: 'a-2', name: 'Twin', kind: 'terminal', text: 'ls', enter: false },
    { id: 'quick-3', name: 'npm run lint -- --fix', kind: 'terminal', text: 'npm run lint -- --fix', enter: true },
    { id: 'b', name: 'hello', kind: 'prompt', text: 'hello' },
  ]);
});

test('saving tidies a command, names an unnamed one from its first line, and refuses an empty one', () => {
  assert.deepEqual(finishQuick({ id: 'x', name: ' ', kind: 'terminal', text: 'npm test\nnpm run build\n', enter: false, project: '/r' }), {
    id: 'x',
    name: 'npm test',
    kind: 'terminal',
    text: 'npm test\nnpm run build',
    enter: false,
    project: '/r',
  });
  // A prompt carries no Enter switch; it's always sent.
  assert.deepEqual(finishQuick({ id: 'y', name: 'Lint', kind: 'prompt', text: 'fix lint', enter: false }), {
    id: 'y',
    name: 'Lint',
    kind: 'prompt',
    text: 'fix lint',
  });
  assert.equal(finishQuick({ id: 'z', name: 'Empty', kind: 'prompt', text: ' \n ' }), 'Write the prompt to send.');
  assert.equal(finishQuick({ id: 'z', name: 'Empty', kind: 'terminal', text: '' }), 'Write what to type.');
  assert.equal(finishQuick({ id: 'z', name: 'Long', kind: 'prompt', text: 'x'.repeat(8001) }), 'Keep it under 8000 characters.');
});

test('add, edit, delete and reorder keep the rest of the list as it was', () => {
  const list = quickCommands({});
  const id = newQuickId(list, 1000);
  assert.equal(id, 'quick-rs');
  assert.equal(newQuickId([...list, { id: 'quick-rs' }], 1000), 'quick-rs-2');
  const added = upsertQuick(list, { id, name: 'Lint', kind: 'terminal', text: 'npm run lint', enter: true });
  assert.deepEqual(ids(added), ['seed-tests', 'seed-git-status', 'quick-rs']);
  const edited = upsertQuick(added, { ...added[0], name: 'Tests' });
  assert.deepEqual(ids(edited), ids(added));
  assert.equal(edited[0].name, 'Tests');
  assert.equal(edited[1], added[1]);
  assert.deepEqual(ids(moveQuick(added, 'quick-rs', -1)), ['seed-tests', 'quick-rs', 'seed-git-status']);
  assert.deepEqual(ids(moveQuick(added, 'seed-tests', -1)), ids(added), 'the first one stays first');
  assert.deepEqual(ids(moveQuick(added, 'quick-rs', 5)), ids(added), 'the last one stays last');
  assert.deepEqual(ids(moveQuick(added, 'gone', 1)), ids(added));
  assert.deepEqual(ids(removeQuick(added, 'seed-git-status')), ['seed-tests', 'quick-rs']);
});

// ---- scope ----

const LIST = [
  { id: 'g1', name: 'Tests', kind: 'prompt', text: 'run the tests' },
  { id: 'a1', name: 'Deploy notes', kind: 'prompt', text: 'write deploy notes', project: '/repo/a' },
  { id: 'g2', name: 'Status', kind: 'terminal', text: 'git status', enter: true },
  { id: 'b1', name: 'Seed db', kind: 'terminal', text: 'npm run seed', enter: true, project: '/repo/b' },
  { id: 'a2', name: 'Dev', kind: 'terminal', text: 'npm run dev', enter: true, project: '/repo/a' },
];

test("a thread gets its own project's commands first, then every project's, never another project's", () => {
  const a = quickFor(LIST, '/repo/a', 'agent');
  assert.deepEqual(ids(a.project), ['a1', 'a2']);
  assert.deepEqual(ids(a.every), ['g1', 'g2']);
  const none = quickFor(LIST, null, 'agent');
  assert.deepEqual(ids(none.project), []);
  assert.deepEqual(ids(none.every), ['g1', 'g2']);
  // A repo path that only starts the same doesn't count as the project.
  assert.deepEqual(ids(quickFor(LIST, '/repo/a-two', 'agent').project), []);
});

test('a plain shell is offered only terminal text', () => {
  const shell = quickFor(LIST, '/repo/a', 'shell');
  assert.deepEqual(ids(shell.project), ['a2']);
  assert.deepEqual(ids(shell.every), ['g2']);
});

// ---- where a send goes ----

const AGENT = { session: 'agent', reading: false, alive: true, waiting: false, canRead: true };
const prompt = { kind: 'prompt' };
const run = { kind: 'terminal', enter: true };
const typeOnly = { kind: 'terminal', enter: false };

test('a prompt, and terminal text with Enter, go through the queue to an agent whatever it is doing', () => {
  for (const on of [AGENT, { ...AGENT, reading: true }, { ...AGENT, waiting: true }, { ...AGENT, alive: false }]) {
    assert.deepEqual(quickRoute(prompt, on), { to: 'send' });
    assert.deepEqual(quickRoute(run, on), { to: 'send' });
  }
});

test('terminal text without Enter is typed in, or put in the reply box where typing would be lost or answer a menu', () => {
  assert.deepEqual(quickRoute(typeOnly, AGENT), { to: 'type', enter: false });
  assert.deepEqual(quickRoute(typeOnly, { ...AGENT, reading: true }), { to: 'draft' });
  assert.deepEqual(quickRoute(typeOnly, { ...AGENT, waiting: true }), { to: 'draft' });
  assert.deepEqual(quickRoute(typeOnly, { ...AGENT, alive: false }), { to: 'draft' });
  assert.deepEqual(quickRoute(typeOnly, { ...AGENT, alive: false, canRead: false }), {
    to: 'none',
    why: "It's asleep or waiting on you. Open its terminal and try again.",
  });
});

test('a shell takes terminal text as typed, and refuses a prompt', () => {
  const shell = { ...AGENT, session: 'shell' };
  assert.deepEqual(quickRoute(run, shell), { to: 'type', enter: true });
  assert.deepEqual(quickRoute(typeOnly, shell), { to: 'type', enter: false });
  assert.deepEqual(quickRoute(prompt, shell), { to: 'none', why: 'A prompt needs an agent thread, and this is a shell.' });
});

test('the line a menu shows says what a command sends', () => {
  assert.equal(quickDetail(LIST[0]), 'run the tests');
  assert.equal(quickDetail(LIST[2]), 'Run: git status');
  assert.equal(quickDetail({ ...LIST[2], enter: false, text: 'git commit -m ""\ngit push' }), 'Type: git commit -m "" …');
});
