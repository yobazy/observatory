import test from 'node:test';
import assert from 'node:assert/strict';
import { limitAdvice } from '../src/nebula/limitRouting.ts';

const NOW = 2_000_000_000_000;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const plan = (provider, session, weekly, more = {}) => ({
  provider, status: 'ok', plan: null, monthly: null, extra: null, fableWeekly: null, error: null, updatedAt: NOW,
  session: { usedPercent: session, windowMinutes: 300, resetsAt: NOW + 10 * MIN },
  weekly: { usedPercent: weekly, windowMinutes: 10_080, resetsAt: NOW + 3 * DAY },
  ...more,
});
const both = (claude, codex) => ({ providers: [plan('claude', ...claude), plan('codex', ...codex)] });

test('a full Claude offers Codex, with both plans said, until Claude resets', () => {
  const report = both([100, 40], [20, 60]);
  assert.deepEqual(limitAdvice(report, 'claude', NOW), {
    agent: 'codex',
    text: 'Claude 5-hour full, resets in 10m · Codex weekly 40% left, resets in 3d',
  });
  assert.equal(limitAdvice(report, 'claude', NOW + 10 * MIN), null);
});

test('an agent with room is left alone, whatever the other has', () => {
  assert.equal(limitAdvice(both([89, 10], [0, 0]), 'claude', NOW), null);
  assert.equal(limitAdvice(both([0, 0], [79, 79]), 'codex', NOW), null);
});

test('nearly full moves only to one with ample room, and Codex is spared sooner', () => {
  assert.equal(limitAdvice(both([90, 10], [10, 79]), 'claude', NOW).agent, 'codex');
  assert.equal(limitAdvice(both([90, 10], [10, 80]), 'claude', NOW), null);
  assert.equal(limitAdvice(both([79, 10], [10, 80]), 'codex', NOW).agent, 'claude');
});

test('a full week holds an agent after its five hours reset', () => {
  const report = both([100, 100], [10, 95]);
  assert.match(limitAdvice(report, 'claude', NOW).text, /^Claude weekly full, resets in 3d · /);
  assert.equal(limitAdvice(report, 'claude', NOW + 10 * MIN).agent, 'codex');
});

test('with both full it says so and offers neither', () => {
  assert.equal(limitAdvice(both([100, 10], [10, 100]), 'claude', NOW).agent, null);
  assert.equal(limitAdvice(both([100, 10], [10, 100]), 'codex', NOW).agent, null);
});

test("Fable's own full week doesn't count against Claude", () => {
  const report = both([10, 10], [10, 10]);
  report.providers[0].fableWeekly = { usedPercent: 100, windowMinutes: 10_080, resetsAt: NOW + DAY };
  assert.equal(limitAdvice(report, 'claude', NOW), null);
});

test('missing, stale, failed or broken readings give no advice', () => {
  const full = both([100, 10], [10, 10]);
  assert.equal(limitAdvice(null, 'claude', NOW), null);
  assert.equal(limitAdvice({ providers: [full.providers[0]] }, 'claude', NOW), null);
  for (const patch of [{ status: 'error' }, { session: null, weekly: null }, { updatedAt: 0 }, { updatedAt: NOW - 30 * MIN }, { session: { usedPercent: NaN, windowMinutes: 300, resetsAt: null } }]) {
    for (const i of [0, 1]) {
      const report = structuredClone(full);
      Object.assign(report.providers[i], patch);
      assert.equal(limitAdvice(report, 'claude', NOW), null, JSON.stringify([i, patch]));
    }
  }
});

test('a configured Gemini with fresh quota can take a task when the other plans are tight', () => {
  const report = both([99, 1], [50, 95]);
  report.providers.push(plan('gemini', 2, 0));
  assert.equal(limitAdvice(report, 'claude', NOW), null);
  const options = ['claude', 'codex', 'gemini'];
  assert.equal(limitAdvice(report, 'claude', NOW, options).agent, 'gemini');
  assert.equal(limitAdvice(report, 'claude', NOW, ['claude', 'gemini']).agent, 'gemini');
  report.providers[2].status = 'error';
  assert.equal(limitAdvice(report, 'claude', NOW, options), null);
});
