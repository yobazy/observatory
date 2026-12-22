// A thread shows "needs you" only when it really waits on you: a permission
// prompt, an AskUserQuestion or MCP choice, a trust prompt, or a finished
// turn whose reply asks something. nebula's needs_feedback for a Claude
// thread is held as working until its screen or hooks show the wait
// (waitCheck.ts, holds.ts), so a late or borrowed one flags nothing, and its
// lead hears nothing. The screens of real prompts are in the moment fixtures
// (moments.regression.test.mjs); the ones here are the cases that used to flag.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { checkWait } = await import('../src/nebula/waitCheck.ts');
const { held, unseenWaits, waitSeen } = await import('../src/nebula/holds.ts');
const { leadEvents } = await import('../src/nebula/lead.ts');
const { pendingCard } = await import('../src/nebula/openDecisions.ts');

const T = 1_000_000;
const RULE = '─'.repeat(60);
const footer = ['', RULE, '❯ ', RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)'];

// (a) Its turn is over and it sits at its prompt while its background
// subagents work: a subagent's permission_prompt notification set
// needs_feedback, and nothing on the foreground clears it.
const atPromptWithSubagents = [
  '⏺ Started 2 agents in the background to review the sync and the cart.',
  '',
  '  I\'ll report back when both are done.',
  '',
  '✻ Cogitated for 4s · 2 background tasks still running',
  ...footer,
];

// (b) Between tool steps, thinking.
const thinking = [
  '⏺ Update(src/cart/sync.ts)',
  '  ⎿  Updated src/cart/sync.ts with 4 additions and 1 removal',
  '',
  '✻ Thinking… (12s · ↓ 300 tokens · thought for 2s)',
  ...footer.slice(0, 4),
  '  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt',
];

// (c) Reading files, nothing asked.
const reading = [
  '⏺ Reading 3 files…',
  '  ⎿  src/cart/sync.ts',
  '     src/cart/queue.ts',
  '',
  '✶ Twisting… (4s · ↓ 349 tokens)',
  ...footer.slice(0, 4),
  '  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt',
];

test('(a) a thread at its prompt while its background subagents work is not waiting on you', () => {
  assert.equal(checkWait({ since: T, screen: atPromptWithSubagents }), 'working');
});

test('(b) a thread thinking between tool steps is not waiting on you', () => {
  assert.equal(checkWait({ since: T, screen: thinking }), 'working');
});

test('(c) a thread reading files with no question up is not waiting on you', () => {
  assert.equal(checkWait({ since: T, screen: reading }), 'working');
});

test('a numbered list in the reply above the spinner is not a menu', () => {
  const screen = ['⏺ Next:', '  1. Read the sync', '  2. Fix the queue', '', '✳ Pondering… (3s · esc to interrupt)', ...footer];
  assert.equal(checkWait({ since: T, screen }), 'working');
});

test('a permission prompt is waiting on you', () => {
  const screen = [
    ' Bash command',
    '',
    '   rm -rf build',
    '   Clear the build folder',
    '',
    ' Do you want to proceed?',
    ' ❯ 1. Yes',
    "   2. Yes, and don't ask again for rm commands in this project",
    '   3. No, and tell Claude what to do differently (esc)',
  ];
  assert.equal(checkWait({ since: T, screen }), 'waiting');
});

test('a folder trust prompt is waiting on you', () => {
  const screen = [
    ' Do you trust the files in this folder?',
    '',
    ' /work/storefront',
    '',
    ' Claude Code may read, write, or execute files contained in this directory.',
    '',
    ' ❯ 1. Yes, proceed',
    '   2. No, exit',
    '',
    ' Enter to confirm · Esc to exit',
  ];
  assert.equal(checkWait({ since: T, screen }), 'waiting');
});

test("an MCP server's question a hook reported is waiting on you, though the screen shows no menu", () => {
  const report = { state: 'blocked', kind: 'question', at: T + 200 };
  assert.equal(checkWait({ since: T, screen: atPromptWithSubagents, report }), 'waiting');
  // One from before this wait began speaks for an earlier one.
  assert.equal(checkWait({ since: T, screen: atPromptWithSubagents, report: { ...report, at: T - 60_000 } }), 'working');
});

test('a thread with no screen to read goes by nebula', () => {
  assert.equal(checkWait({ since: T, screen: null }), 'waiting');
});

const claude = { id: 'c1', name: 'Cart sync', kind: 'claude', worktree_id: 'w1', status: 'running', status_changed_at: T, alive: true, archived: false };

test("nebula's needs_feedback shows as working until the screen shows the wait, then as waiting until nebula moves on", () => {
  const row = { ...claude, status: 'needs_feedback', status_changed_at: T + 1_000 };
  assert.equal(held(row).status, 'running');
  assert.deepEqual(unseenWaits().filter((w) => w.id === 'c1'), [{ id: 'c1', since: T + 1_000 }]);
  // Seen for another wait: this one stays unseen.
  waitSeen('c1', T);
  assert.equal(held(row).status, 'running');
  waitSeen('c1', T + 1_000);
  assert.equal(held(row).status, 'needs_feedback');
  assert.deepEqual(unseenWaits().filter((w) => w.id === 'c1'), []);
  // A new wait has to show again.
  assert.equal(held({ ...row, status_changed_at: T + 5_000 }).status, 'running');
  // Nebula back at running lets it go.
  assert.equal(held({ ...claude, status_changed_at: T + 6_000 }).status, 'running');
  assert.deepEqual(unseenWaits().filter((w) => w.id === 'c1'), []);
});

test("other harnesses' needs_feedback shows as nebula says", () => {
  assert.equal(held({ ...claude, id: 'x1', kind: 'codex', status: 'needs_feedback' }).status, 'needs_feedback');
});

test('the lead hears "needs you" only once the wait has shown', () => {
  const state = (status) => ({ c1: { id: 'c1', projectId: 'p1', status, archived: false, failed: null, pr: null } });
  const leads = { p1: 'lead1' };
  const flagged = { ...claude, status: 'needs_feedback', status_changed_at: T + 9_000 };
  const unseen = held(flagged).status;
  assert.deepEqual(leadEvents(state('running'), state(unseen), leads), []);
  waitSeen('c1', T + 9_000);
  assert.deepEqual(
    leadEvents(state(unseen), state(held(flagged).status), leads).map((e) => e.kind),
    ['needs you'],
  );
  held({ ...claude, status_changed_at: T + 10_000 });
});

test('a finished turn whose reply asks you something, or has decisions under Needs you, waits on you', () => {
  const reply = (text) => pendingCard([{ n: 0, kind: 'you', text: 'fix the sync' }, { n: 1, kind: 'claude', text }]);
  assert.notEqual(reply('Fixed the sync.\n\n**Needs you**\n\n1. Ship today?  A today · B Monday\n\n🟠 Keep open: waiting on 1'), null);
  assert.notEqual(reply('Fixed the sync.\n\n**Needs you**\n\nShould I open the PR now?\n\n🟠 Keep open: waiting on you'), null);
  assert.equal(reply('Fixed the sync and pushed it.\n\n✅ Safe to close'), null);
});
