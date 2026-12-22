import test from 'node:test';
import assert from 'node:assert/strict';
import xterm from '@xterm/xterm';
import { replayScreen } from '../src/nebula/replay.ts';
import { findQuestion } from '../src/nebula/question.ts';

// OpenCode 1.19's permission prompt at 49 columns, colours as it draws them.
const PLAIN = '\x1b[38;2;128;128;128;48;2;30;30;30m';
const LIT = '\x1b[38;2;10;10;10;48;2;245;167;66m';
// Only what changed is drawn again, so at the end of its output the gaps
// between the choices can have no colour of their own.
const BAR = '\x1b[38;2;245;167;66;48;2;20;20;20m┃\x1b[0m';
const choices = (labels, on) => `  ${BAR}  ` + labels.map((l) => (l === on ? `${LIT} ${l} \x1b[0m` : ` ${PLAIN}${l}\x1b[0m `)).join(' ');
const FIRST = ['Allow once', 'Allow always', 'Reject'];
const prompt = (on, command = 'touch proof.txt') => [
  '  Hello',
  '',
  '  ┃',
  '  ┃  △ Permission required',
  '  ┃    # Shell command',
  '  ┃',
  `  ┃  $ ${command}`,
  '  ┃',
  '  ┃',
  choices(FIRST, on),
  '  ┃',
  '  ┃  ctrl+f fullscreen  ⇆ select  enter confirm',
  '  ┃',
];
const read = async (rows) => findQuestion(await replayScreen((o) => new xterm.Terminal(o), rows.join('\r\n'), { cols: 49, rows: 44 }));

test("OpenCode's permission prompt is read as its choices, from the one it highlights", async () => {
  const q = await read(prompt('Allow once'));
  assert.equal(q.prompt, 'Permission required');
  assert.deepEqual(q.detail, ['Shell command', '', '$ touch proof.txt']);
  assert.deepEqual(q.choices, [
    { key: '1', label: 'Allow once', selected: true, keys: ['\r'] },
    { key: '2', label: 'Allow always', selected: false, keys: ['\x1b[C', '\r'], stays: true },
    { key: '3', label: 'Reject', selected: false, keys: ['\x1b[C', '\x1b[C', '\r'] },
  ]);
});

test('moved in the terminal, the keys count from where the highlight is now', async () => {
  const q = await read(prompt('Reject'));
  assert.deepEqual(q.choices.map((c) => c.keys), [['\x1b[D', '\x1b[D', '\r'], ['\x1b[D', '\r'], ['\r']]);
});

test('two commands asked about in turn are told apart', async () => {
  const [a, b] = [await read(prompt('Allow once')), await read(prompt('Allow once', 'rm -rf build'))];
  assert.equal(a.prompt, b.prompt);
  assert.notEqual(a.about, b.about);
});

test('its "Always allow" step says what it covers, and Cancel goes back', async () => {
  const q = await read([
    '  ┃  △ Always allow',
    '  ┃',
    '  ┃  This will allow the following patterns',
    '  ┃  until OpenCode is restarted',
    '  ┃',
    '  ┃  - touch *',
    '  ┃',
    choices(['Confirm', 'Cancel'], 'Confirm'),
    '  ┃',
    '  ┃  ⇆ select  enter confirm',
  ]);
  assert.equal(q.prompt, 'Always allow');
  assert.equal(q.detail.at(-1), '- touch *');
  assert.deepEqual(q.choices.map((c) => [c.label, c.keys, !!c.stays]), [
    ['Confirm', ['\r'], false],
    ['Cancel', ['\x1b[C', '\r'], true],
  ]);
});

test("with no highlight, or the prompt scrolled up, it isn't one", async () => {
  assert.equal(await read(prompt(null)), null);
  assert.equal(await read([...prompt('Allow once'), ...Array(8).fill('  Done, all of it.')]), null);
});
