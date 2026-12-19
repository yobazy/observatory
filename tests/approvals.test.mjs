import test from 'node:test';
import assert from 'node:assert/strict';
import { findQuestion } from '../src/nebula/question.ts';
import { answeredAbout, answeredIn, answeredLine, answeredOf, declineCopy, declineOf, noteAnswered } from '../src/nebula/approvals.ts';

// The prompt shapes the Read view reads off the terminal (question.test.mjs).
const edit = findQuestion([
  '╭──────────────────────────────────────────────╮',
  '│ Do you want to make this edit to sync.ts?    │',
  '│ ❯ 1. Yes                                     │',
  "│   2. Yes, and don't ask again this session   │",
  '│   3. No, and tell Claude what to do          │',
  '│      differently (esc)                       │',
  '╰──────────────────────────────────────────────╯',
]);
const bash = findQuestion([
  '────────────────────────────────────────────────',
  ' Bash command',
  '',
  '   gh pr checks 114 --watch',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. No, and tell Claude what to do differently (esc)',
]);
const mcp = findQuestion([
  '────────────────────────────────────────────────',
  '  MCP server “sandbox db” requests your input',
  '',
  '  Run it on project sandbox?',
  '',
  '    Accept  ❯ Decline',
  '',
  '  ↑/↓ to navigate · Esc to cancel',
]);
const plan = findQuestion([
  ' Would you like to proceed?',
  '',
  ' ❯ 1. Yes, and auto-accept edits',
  '   2. Yes, and manually approve edits',
  '   3. No, keep planning',
]);
const quiz = findQuestion([
  '────────────────────────────────',
  '←  ☐ Bus  ☐ Food  ✔ Submit  →',
  '',
  'Do you want the shuttle from the hotel?',
  '',
  '❯ 1. No, thank you',
  '     You get to the venue yourself.',
  '  2. Yes, please',
  '     Take the 5:30 PM shuttle.',
  '  3. Type something.',
  '────────────────────────────────',
  '  4. Chat about this',
]);

test("the decline is the prompt's own No, Decline for an MCP server, and a plan's keep planning", () => {
  assert.equal(declineOf(edit).choice.label, 'No, and tell Claude what to do differently (esc)');
  assert.equal(declineOf(edit).plan, false);
  assert.equal(declineOf(bash).choice.key, '2');
  assert.equal(declineOf(mcp).choice.label, 'Decline');
  assert.deepEqual(declineOf(mcp).choice.keys, ['\r']);
  assert.equal(declineOf(plan).choice.label, 'No, keep planning');
  assert.equal(declineOf(plan).plan, true);
});

test('a question the agent put to you has no decline, nor does nothing', () => {
  assert.ok(quiz, 'the quiz reads as a question');
  assert.equal(declineOf(quiz), null);
  assert.equal(declineOf(null), null);
  assert.equal(declineOf({ prompt: 'Pick', choices: [{ key: '1', label: 'Red', selected: true }, { key: '2', label: 'Blue', selected: false }] }), null);
});

test('the words field and its button say what they do', () => {
  assert.deepEqual(declineCopy(false, 'Claude'), { placeholder: 'Or tell Claude what to do instead…', button: 'Deny and send' });
  assert.deepEqual(declineCopy(true, 'Claude'), { placeholder: 'Or tell Claude what to change…', button: 'Send and keep planning' });
});

test('an answered prompt reads as one line with its mark and what it was about', () => {
  const allowed = answeredOf(bash, bash.choices[0], 7, 1000);
  assert.deepEqual(allowed, { after: 7, at: 1000, tool: 'Bash', detail: 'gh pr checks 114 --watch', verdict: 'allowed' });
  assert.deepEqual(answeredLine(allowed), { mark: '✓', lead: 'You allowed', tail: '' });
  const always = answeredOf(edit, edit.choices[1], 7, 1000);
  assert.equal(always.tool, 'Edit sync.ts');
  assert.deepEqual(answeredLine(always), { mark: '✓', lead: 'You allowed', tail: ' for this session' });
  const denied = answeredOf(edit, edit.choices[2], 7, 1000, '  use the other cart file  ');
  assert.equal(denied.verdict, 'denied');
  assert.equal(denied.words, 'use the other cart file');
  assert.equal(answeredLine(denied).lead, 'You denied');
  const declined = answeredOf(mcp, mcp.choices[1], 7, 1000);
  assert.deepEqual([declined.verdict, declined.tool], ['denied', 'MCP server “sandbox db”']);
});

test("text above a prompt that isn't a tool's panel header isn't taken for the tool", () => {
  const q = { prompt: 'Do you want to make this edit to sync.ts?', detail: ['✻ Claude Code', 'cwd: ~/code/storefront'], choices: [{ key: '1', label: 'Yes', selected: true }] };
  assert.equal(answeredOf(q, q.choices[0], 1, 1).tool, 'Edit sync.ts');
  const other = { ...q, prompt: 'Do you want to proceed?' };
  assert.deepEqual([answeredOf(other, q.choices[0], 1, 1).tool, answeredOf(other, q.choices[0], 1, 1).detail], ['Do you want to proceed?', undefined]);
});

test('a prompt with no tool to name still reads as one sentence', () => {
  const a = { after: 1, at: 1, verdict: 'allowed', tool: 'Do you want to proceed?' };
  assert.equal(answeredAbout(a), 'it to proceed');
  assert.equal(answeredAbout({ ...a, verdict: 'answered' }), 'a prompt');
  assert.equal(answeredAbout({ ...a, tool: 'Which model?', verdict: 'answered' }), '“Which model?”');
  assert.equal(answeredAbout({ ...a, tool: 'Edit sync.ts' }), 'Edit sync.ts');
});

test('an answer that is neither yes nor no says what was picked', () => {
  const q = { prompt: 'Which model?', choices: [{ key: '1', label: 'Opus', selected: true }, { key: '2', label: 'Sonnet', selected: false }] };
  const a = answeredOf(q, q.choices[1], 3, 1);
  assert.deepEqual(answeredLine(a), { mark: '•', lead: 'You answered', tail: ': Sonnet' });
  assert.equal(a.tool, 'Which model?');
});

test("a thread's answers are kept on this device, the newest 60", () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  for (let i = 0; i < 65; i++) noteAnswered('a1:s1', { after: i, at: i, verdict: 'allowed', tool: 'Bash' });
  noteAnswered('a2:s1', { after: 1, at: 1, verdict: 'denied', tool: 'Edit x' });
  const kept = answeredIn('a1:s1');
  assert.equal(kept.length, 60);
  assert.equal(kept[0].after, 5);
  assert.equal(answeredIn('a2:s1')[0].tool, 'Edit x');
  assert.deepEqual(answeredIn('nobody'), []);
  delete globalThis.localStorage;
});
