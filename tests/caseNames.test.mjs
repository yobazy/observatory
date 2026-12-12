// macOS folders ignore case, so `TermKeys.tsx` beside `termKeys.ts` makes
// `import "./TermKeys"` find the wrong file there while Linux CI passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('no two source modules differ only in case', () => {
  const files = execFileSync('git', ['ls-files', 'src', 'mobile/src'], { encoding: 'utf8' }).split('\n');
  const seen = new Map();
  const clashes = [];
  for (const f of files) {
    const m = f.match(/^(.*)\.(ts|tsx|js|jsx|mjs)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const other = seen.get(key);
    if (other && other !== m[1]) clashes.push(`${other} / ${f}`);
    else seen.set(key, m[1]);
  }
  assert.deepEqual(clashes, []);
});
