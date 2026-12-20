import test from 'node:test';
import assert from 'node:assert/strict';
import { QUIET_MS, SETTLE_MS, screenIdle, stalled, worthReading } from '../src/nebula/stall.ts';

const idlePrompt = [
  '⏺ Adding the mascot.',
  '  ⎿  API Error: Request timed out.',
  '',
  '────────────────────────────────',
  '> ',
  '────────────────────────────────',
  '  ? for shortcuts',
];

test('an input box with no spinner is idle', () => {
  assert.equal(screenIdle(idlePrompt), true);
});

test('a spinner, with or without its hint, is busy', () => {
  assert.equal(screenIdle([...idlePrompt.slice(0, 2), '✻ Thinking… (12s · ↓ 300 tokens · esc to interrupt)', ...idlePrompt.slice(3)]), false);
  assert.equal(screenIdle([...idlePrompt.slice(0, 2), '✶ Pondering… (3s)', ...idlePrompt.slice(3)]), false);
});

test('a menu waiting on you is not idle', () => {
  assert.equal(
    screenIdle([' Bash command', '', '   rm -rf build', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No, and tell Claude what to do differently']),
    false,
  );
});

const t0 = 1_000_000;
const running = { status: 'running', status_changed_at: t0 };
const later = t0 + QUIET_MS + 1;

test('quiet at its prompt with the turn never ended in the log is stalled', () => {
  assert.equal(stalled(running, t0, { turnEndedAt: null }, later), true);
  // The turn before it ended long ago: still this turn never did.
  assert.equal(stalled(running, t0, { turnEndedAt: t0 - 5_000 }, later), true);
});

test('not yet quiet long enough, or busy, is not', () => {
  assert.equal(stalled(running, later - 1_000, { turnEndedAt: null }, later), false);
  assert.equal(stalled(running, null, { turnEndedAt: null }, later), false);
  assert.equal(stalled({ status: 'running', status_changed_at: later - 1_000 }, t0, { turnEndedAt: null }, later), false);
});

test('a turn that ended with subagents still out stays running', () => {
  assert.equal(stalled(running, t0, { turnEndedAt: t0 + 2_000 }, later), false);
});

test('no log to read, or not running, is left alone', () => {
  assert.equal(stalled(running, t0, null, later), false);
  assert.equal(stalled({ status: 'needs_feedback', status_changed_at: t0 }, t0, { turnEndedAt: null }, later), false);
});

// Codex back at its box with a command still going, as 0.179 draws it: the
// moment of 2026-12-20, where the Read view went on saying Thinking.
const codexPrompt = [
  '  The Nebula daemon was offline, so live delegation still needs verification against a real session.',
  '',
  '  1 background terminal running · /ps to view · /stop to close',
  '',
  '› Ask Codex to do anything',
  '',
  '  GPT-6.3-Astra low · /data/repos/observatory · Design multi-agent thread layout  ← for agents · ? for shortcuts',
];
const codex = { ...running, kind: 'codex' };

test('Codex at its box is idle with a command in the background, and busy while it works', () => {
  assert.equal(screenIdle(codexPrompt), true);
  assert.equal(screenIdle(['• Working (12s • esc to interrupt)', ...codexPrompt.slice(1)]), false);
  // A narrow window cuts the hint off.
  assert.equal(screenIdle(['• Working (12s • es', ...codexPrompt.slice(1)]), false);
});

test("a Codex turn its log says is over is stopped soon after, though nebula says running", () => {
  const idle = t0 + 60_000;
  const log = { turnEndedAt: idle - 1_000 };
  assert.equal(stalled(codex, idle, log, idle + SETTLE_MS - 1), false);
  assert.equal(stalled(codex, idle, log, idle + SETTLE_MS), true);
  // Claude's is held for its subagents, however long.
  assert.equal(stalled({ ...running, kind: 'claude' }, idle, log, idle + 10 * QUIET_MS), false);
  // Mid-turn, the last ending is the turn before's.
  assert.equal(stalled(codex, idle, { turnEndedAt: t0 - 1 }, idle + SETTLE_MS), false);
});

test("Codex's log is read once it settles, and again once it's been quiet", () => {
  assert.equal(worthReading(codex, t0, t0 + SETTLE_MS - 1), null);
  assert.equal(worthReading(codex, t0, t0 + SETTLE_MS), 'settled');
  assert.equal(worthReading(codex, t0, later), 'quiet');
  assert.equal(worthReading({ ...running, kind: 'claude' }, t0, t0 + SETTLE_MS), null);
  assert.equal(worthReading({ ...running, kind: 'claude' }, t0, later), 'quiet');
});
