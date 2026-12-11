import test from 'node:test';
import assert from 'node:assert/strict';
import { fuzzy, rowMatch } from '../src/nebula/fuzzy.ts';
import { relativeTime } from '../src/nebula/age.ts';

test('fuzzy() says where each typed character matched, in order', () => {
  assert.deepEqual(fuzzy('scs', 'Sequential Cart Sync')?.hits, [0, 11, 16]);
  assert.deepEqual(fuzzy('cart', 'Sequential Cart Sync')?.hits, [11, 12, 13, 14]);
  // Spaces in the query are skipped, not matched.
  assert.deepEqual(fuzzy('cart sync', 'Sequential Cart Sync')?.hits, [11, 12, 13, 14, 16, 17, 18, 19]);
});

test('fuzzy() is null when a character is missing or out of order', () => {
  assert.equal(fuzzy('xyz', 'Sequential Cart Sync'), null);
  assert.equal(fuzzy('ts', 'st'), null);
});

test('fuzzy() scores runs and word starts above scattered letters, and a prefix highest', () => {
  const run = fuzzy('sync', 'Cart sync').score;
  const scattered = fuzzy('sync', 'some yellow nice cars').score;
  assert.ok(run > scattered);
  assert.ok(fuzzy('cart', 'Cart sync').score > fuzzy('cart', 'Sequential Cart Sync').score);
});

test('fuzzy() counts positions in characters, not UTF-16 units, so marks line up past an emoji', () => {
  assert.deepEqual(fuzzy('ab', '🚀 ab')?.hits, [2, 3]);
});

test('a row matched across label and detail splits its marks back into each part', () => {
  assert.deepEqual(rowMatch('cart', 'Cart Sync', 'storefront'), { score: fuzzy('cart', 'Cart Sync').score, label: [0, 1, 2, 3], detail: [] });
  const m = rowMatch('sync store', 'Cart Sync', 'storefront');
  assert.deepEqual(m.label, [5, 6, 7, 8]);
  assert.deepEqual(m.detail, [0, 1, 2, 3, 4]);
  assert.equal(rowMatch('zzz', 'Cart Sync', 'storefront'), null);
});

test('relativeTime() reads as a short age', () => {
  const now = 10_000_000_000;
  assert.equal(relativeTime(0, now), '');
  assert.equal(relativeTime(now - 20_000, now), 'now');
  assert.equal(relativeTime(now + 5_000, now), 'now');
  assert.equal(relativeTime(now - 3 * 60_000, now), '3m');
  assert.equal(relativeTime(now - 59 * 60_000, now), '59m');
  assert.equal(relativeTime(now - 2 * 3_600_000, now), '2h');
  assert.equal(relativeTime(now - 4 * 86_400_000, now), '4d');
  assert.equal(relativeTime(now - 65 * 86_400_000, now), '2mo');
});
