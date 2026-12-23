import test from 'node:test';
import assert from 'node:assert/strict';
import { claimLive, claimTurn, keepClaim, parseShared, passTurn, settleClaim, turnMs, turnSettled } from '../src/nebula/reviewShared.ts';

const T = 1_800_000_000_000;
const rec = { state: 'passed', key: 'k', failures: [], fails: 0, at: 5 };

test('a turn nobody has is claimed by the first copy to ask, and by no other while that one says it is there', () => {
  const mac = claimTurn({}, 'mac', T, T + 10_000);
  assert.deepEqual(mac, { doing: { copy: 'mac', since: T + 10_000, at: T + 10_000 } });
  assert.equal(claimTurn(mac, 'pc', T, T + 10_001), null);
  assert.equal(claimTurn(mac, 'pc', T, T + 69_999), null);
  // Said again, it holds a minute from then.
  const kept = keepClaim(mac, 'mac', T + 50_000);
  assert.deepEqual(kept.doing, { copy: 'mac', since: T + 10_000, at: T + 50_000 });
  assert.equal(claimTurn(kept, 'pc', T, T + 109_999), null);
  assert.equal(keepClaim(mac, 'pc', T + 50_000), null);
});

test('a copy that went quiet for a minute has stopped, and another takes the thread', () => {
  const mac = claimTurn({ rec }, 'mac', T, T + 10_000);
  assert.equal(claimLive(mac, T + 69_999), true);
  assert.equal(claimLive(mac, T + 70_000), false);
  assert.deepEqual(claimTurn(mac, 'pc', T, T + 70_000), { rec, doing: { copy: 'pc', since: T + 70_000, at: T + 70_000 } });
  // A clock put back counts as long ago, not as just now.
  assert.equal(claimLive(mac, T - 60_000), false);
});

test('a settled turn is nobody\'s again, however a copy timed its end; one that ended after the claim is new', () => {
  const done = settleClaim(claimTurn({}, 'pc', T, T + 10_000), 'pc', rec);
  assert.deepEqual(done, { rec, settled: T + 10_000 });
  assert.equal(claimTurn(done, 'mac', T, T + 20_000), null);
  // The same end as a hook timed it, a little off.
  assert.equal(claimTurn(done, 'mac', T + 3_000, T + 20_000), null);
  assert.equal(turnSettled(done, T + 10_001), false);
  // The thread ran again while it was checked, and ended before the check did.
  assert.deepEqual(claimTurn(done, 'mac', T + 30_000, T + 40_000).doing, { copy: 'mac', since: T + 40_000, at: T + 40_000 });
});

test("what a copy found doesn't count once the thread was taken from it", () => {
  const pc = claimTurn(claimTurn({ rec }, 'mac', T, T + 10_000), 'pc', T, T + 80_000);
  assert.equal(settleClaim(pc, 'mac', { ...rec, state: 'failed' }), null);
  assert.equal(keepClaim(pc, 'mac', T + 81_000), null);
  // Settled with nothing found (the thread moved on): what was found before stays.
  assert.deepEqual(settleClaim(pc, 'pc'), { rec, settled: T + 80_000 });
  assert.equal(settleClaim({ rec }, 'pc'), null);
});

test("a turn an app found nothing to check in is settled for every copy, and the next one isn't", () => {
  const passed = passTurn({ rec }, T, T + 12_000);
  assert.deepEqual(passed, { rec, settled: T + 10_000 });
  assert.equal(claimTurn(passed, 'pc', T, T + 30_000), null);
  assert.equal(claimTurn(passed, 'pc', T + 2_000, T + 30_000), null);
  assert.notEqual(claimTurn(passed, 'pc', T + 11_000, T + 30_000), null);
  // Not while a copy is at it, nor twice.
  assert.equal(passTurn(claimTurn({}, 'pc', T, T + 10_000), T, T + 12_000), null);
  assert.equal(passTurn(passed, T, T + 13_000), null);
});

test("a fail that hasn't been told to the thread says so until its copy is done", () => {
  const found = { ...claimTurn({}, 'pc', T, T + 10_000), rec: { ...rec, state: 'failed', sent: 'fix it' }, unsent: true };
  assert.equal(parseShared(JSON.parse(JSON.stringify(found))).unsent, true);
  assert.equal(claimTurn(found, 'mac', T, T + 80_000).unsent, true);
  assert.equal(settleClaim(found, 'pc').unsent, undefined);
  assert.equal(parseShared({ unsent: 'yes' }).unsent, undefined);
});

test('a record is read whatever its file holds, and a turn timed in seconds is one in ms', () => {
  for (const raw of [null, 'x', 7, [], { doing: 'mac' }, { doing: { copy: 'mac', at: 'now', since: 1 } }, { settled: 'soon' }, { rec: 'passed' }]) assert.deepEqual(parseShared(raw), {});
  const whole = { rec, settled: 4, doing: { copy: 'mac', since: 6, at: 7 } };
  assert.deepEqual(parseShared({ ...whole, more: true }), whole);
  assert.equal(turnMs(1_800_000_000), T);
  assert.equal(turnMs(T), T);
});
