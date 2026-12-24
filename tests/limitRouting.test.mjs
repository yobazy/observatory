import test from 'node:test';
import assert from 'node:assert/strict';
import { limitAdvice } from '../src/nebula/limitRouting.ts';
import { mockLimits } from '../src/nebula/mockLimits.ts';

const now = 2_000_000_000_000;
const minute = 60_000;

test('use Codex during a Claude outage, then conserve Codex after reset', () => {
  const report = mockLimits(now);
  const [claude, codex] = report.providers;
  Object.assign(claude.session, { usedPercent: 100, resetsAt: now + 10 * minute });
  codex.weekly.usedPercent = 96;
  claude.fableWeekly.usedPercent = 100;
  const advice = limitAdvice(report, now);
  assert.equal(advice.agent, 'codex');
  assert.match(advice.text, /Claude 5-hour full, resets in 10m/);
  assert.match(advice.text, /Codex weekly 4% left/);
  assert.equal(limitAdvice(report, now + 10 * minute).agent, 'claude');
  assert.equal(claude.session.usedPercent, 100);
});

test('wait for the last blocking reset and never recommend an exhausted plan', () => {
  const report = mockLimits(now);
  const [claude, codex] = report.providers;
  claude.session.usedPercent = claude.weekly.usedPercent = codex.weekly.usedPercent = 100;
  claude.session.resetsAt = now + minute;
  assert.equal(limitAdvice(report, now).agent, null);
  assert.match(limitAdvice(report, now).text, /Claude weekly full/);
  assert.equal(limitAdvice(report, now + minute).agent, null);
  claude.weekly.usedPercent = 98;
  assert.equal(limitAdvice(report, now + minute).agent, 'claude');
});

test('only divert near capacity when Codex has room across both windows', () => {
  const report = mockLimits(now);
  const [claude, codex] = report.providers;
  claude.session.usedPercent = 90;
  codex.session.usedPercent = 10;
  codex.weekly.usedPercent = 80;
  assert.equal(limitAdvice(report, now).agent, 'claude');
  codex.weekly.usedPercent = 79;
  assert.equal(limitAdvice(report, now).agent, 'codex');
  claude.session.usedPercent = 89;
  assert.equal(limitAdvice(report, now).agent, 'claude');
});

test('missing, stale, failed or invalid readings give no advice', () => {
  assert.equal(limitAdvice(null, now), null);
  assert.equal(limitAdvice(mockLimits(now), now + 30 * minute), null);
  for (const patch of [{ status: 'error' }, { weekly: null, session: null }, { updatedAt: 0 }, { session: { usedPercent: NaN } }]) {
    const report = mockLimits(now);
    Object.assign(report.providers[0], patch);
    assert.equal(limitAdvice(report, now), null);
  }
});
