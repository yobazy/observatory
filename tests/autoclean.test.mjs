import test from 'node:test';
import assert from 'node:assert/strict';
import { holdsPrWork } from '../src/nebula/autoclean.ts';

test('a branch rebased after its PR merged is the same work; a new commit on it is not', () => {
  assert.equal(holdsPrWork({ headOid: 'abc' }, 'abc'), true);
  assert.equal(holdsPrWork({ headOid: 'abc', rebasedHead: 'ghi' }, 'ghi'), true);
  assert.equal(holdsPrWork({ headOid: 'abc', rebasedHead: 'old' }, 'ghi'), false);
  assert.equal(holdsPrWork({ headOid: 'abc' }, null), false);
});
