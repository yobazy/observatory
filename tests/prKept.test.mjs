import test from 'node:test';
import assert from 'node:assert/strict';
import { afterLookup } from '../src/nebula/prKept.ts';

const merged = { kind: 'found', branch: 'fix', at: 1, pr: { number: 12, state: 'merged' } };
const down = { kind: 'unavailable', branch: 'fix', reason: 'no network', at: 9 };

test("a lookup gh couldn't answer doesn't make the app forget a PR merged", () => {
  assert.deepEqual(afterLookup(merged, down), { ...merged, at: 9 });
  // An open PR may have changed since, and another branch has another PR.
  const open = { ...merged, pr: { number: 12, state: 'open' } };
  assert.equal(afterLookup(open, down), down);
  assert.deepEqual(afterLookup(merged, { ...down, branch: 'next' }).kind, 'unavailable');
  assert.equal(afterLookup(merged, { kind: 'none', branch: 'fix', at: 9 }).kind, 'none');
});
