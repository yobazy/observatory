// An effect that returns what scrollIntoView gives back crashes the app in a
// Chrome where that's a promise: React calls it as the clean-up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const src = new URL('../src/', import.meta.url);

test('no effect hands React what scrollIntoView returns', () => {
  const bad = readdirSync(src, { recursive: true })
    .filter((f) => /\.tsx?$/.test(f))
    .filter((f) => /use(Layout)?Effect\(\s*\(\) =>(?!\s*(?:void\b|\{))[^;{]*scrollIntoView/.test(readFileSync(new URL(f, src), 'utf8')));
  assert.deepEqual(bad, []);
});
