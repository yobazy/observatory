import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiLimits } from '../src/nebula/geminiLimits.ts';
import { barProviders, nextReset } from '../src/nebula/planLimits.ts';

const row = (period, pct, date = '2027-01-01T00:00:00Z') =>
  'Gemini Models\t' + period + ' Limit Remaining\t' + pct + '\t' + date;

test('Gemini shows percent used and both reset times even on a fresh plan', () => {
  const p = geminiLimits([row('Weekly', '100%', '2027-01-05T00:00:00Z'), row('Five Hour', '100%'),
    row('Weekly', '10%').replace('Gemini', 'Other')].join('\r\n'), 50);
  assert.equal(p.status, 'ok');
  assert.deepEqual(p.session, {usedPercent: 0, windowMinutes: 300, resetsAt: Date.parse('2027-01-01T00:00:00Z')});
  assert.deepEqual(p.weekly, {usedPercent: 0, windowMinutes: 10080, resetsAt: Date.parse('2027-01-05T00:00:00Z')});
  assert.equal(barProviders({providers:[p]})[0].provider, 'gemini');
  assert.equal(nextReset({providers:[p]}, 50), p.session.resetsAt);
});

test('partial rows, errors and unrelated models cannot invent quota or leak CLI output', () => {
  const p = geminiLimits(row('Five Hour', '73.5%', 'unknown'), 50);
  assert.deepEqual(p.session, {usedPercent: 26.5, windowMinutes: 300, resetsAt: null});
  assert.equal(p.weekly, null);
  assert.equal(geminiLimits(row('Weekly','0%'), 50).weekly.usedPercent, 100);
  for (const text of ['private error', row('Weekly','101%'), row('Five Hour','-2%'), row('Weekly','22').replace('Gemini','Other')]) {
    const failed = geminiLimits(text, 99, p);
    assert.equal(failed.status, 'error');
    assert.equal(failed.updatedAt, 50);
    assert.equal(failed.session.usedPercent, 26.5);
    assert.ok(!failed.error.includes(text));
    assert.equal(geminiLimits(text, 99).session, null);
  }
});
