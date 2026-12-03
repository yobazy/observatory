import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { check, lowered, parseBaseline, formatBaseline, covered, countLines, readCounts, BASELINE, LIMIT, TEST_LIMIT } = await import(
  '../scripts/max-lines.mjs'
);

test('the repo keeps to the ratchet', () => {
  const problems = check(readCounts(), parseBaseline(readFileSync(BASELINE, 'utf8')));
  assert.deepEqual(problems, []);
});

const m = (o) => new Map(Object.entries(o));

test('a new file over the limit fails; one under it passes', () => {
  assert.deepEqual(check(m({ 'src/a.ts': 601 }), m({})), [`src/a.ts has 601 lines, over the limit of ${LIMIT}: split it`]);
  assert.deepEqual(check(m({ 'src/a.ts': 600, 'tests/a.test.mjs': 900 }), m({})), []);
  assert.equal(check(m({ 'tests/a.test.mjs': TEST_LIMIT + 1 }), m({})).length, 1);
});

test('a listed file may not grow, and one that shrank has to be lowered', () => {
  assert.deepEqual(check(m({ 'src/big.ts': 900 }), m({ 'src/big.ts': 900 })), []);
  assert.deepEqual(check(m({ 'src/big.ts': 901 }), m({ 'src/big.ts': 900 })), [
    'src/big.ts grew to 901 lines; the baseline allows 900: make it smaller',
  ]);
  assert.deepEqual(check(m({ 'src/big.ts': 850 }), m({ 'src/big.ts': 900 })), [
    'src/big.ts shrank to 850 lines (baseline 900): run --update to lock that in',
  ]);
  assert.deepEqual(check(m({ 'src/big.ts': 500 }), m({ 'src/big.ts': 900 })), ['src/big.ts is back under the limit (500): run --update to drop it']);
  assert.deepEqual(check(m({}), m({ 'src/gone.ts': 900 })), ['src/gone.ts is in the baseline but gone: run --update']);
});

test('--update only lowers and drops, never raises or adds', () => {
  const counts = m({ 'src/big.ts': 850, 'src/grew.ts': 990, 'src/fine.ts': 100, 'src/new.ts': 2000 });
  const base = m({ 'src/big.ts': 900, 'src/grew.ts': 950, 'src/fine.ts': 700, 'src/gone.ts': 800 });
  assert.deepEqual(lowered(counts, base), m({ 'src/big.ts': 850, 'src/grew.ts': 950 }));
});

test('the baseline file reads back as written; comments and blanks are skipped', () => {
  const base = m({ 'src/b.ts': 700, 'src/a.ts': 650 });
  const text = formatBaseline(base);
  assert.ok(text.startsWith('# '));
  assert.deepEqual([...parseBaseline(text)], [['src/a.ts', 650], ['src/b.ts', 700]]);
});

test('it covers source, Rust, scripts and tests, not vendored code or fixtures', () => {
  for (const p of ['src/nebula/a.ts', 'src/components/A.tsx', 'src-tauri/src/a.rs', 'scripts/x.mjs', 'tests/a.test.mjs']) assert.equal(covered(p), true, p);
  for (const p of ['src/vendor/pixel-pets/brain.ts', 'src/styles.css', 'tests/fixtures/x/a.mjs', 'README.md', 'src-tauri/build.rs'])
    assert.equal(covered(p), false, p);
  assert.equal(countLines('a\nb\n'), 2);
  assert.equal(countLines('a\nb'), 2);
  assert.equal(countLines(''), 0);
});
