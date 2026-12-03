import test from 'node:test';
import assert from 'node:assert/strict';

const { lastWords, hookNotice } = await import('../src/nebula/workspaceHookText.ts');

const run = (over) => ({ ok: true, code: 0, timed_out: false, log: '/w/.observatory/setup.log', tail: '$ npm ci\nadded 12 packages\n[exit 0]\n', ...over });

test('a run that worked says so in a line', () => {
  assert.equal(hookNotice('setup', 'fix-login', run()), 'Setup ran in fix-login');
});

test('a failure names why, the last thing it printed, and where its log is', () => {
  assert.equal(
    hookNotice('setup', 'fix-login', run({ ok: false, code: 1, tail: '$ npm ci\nnpm ERR! missing lockfile\n[exit 1]\n' })),
    'Setup failed in fix-login: it exited with 1 (npm ERR! missing lockfile). Log: /w/.observatory/setup.log',
  );
  assert.equal(
    hookNotice('archive', 'fix', run({ ok: false, code: null, timed_out: true, tail: '[stopped after 120s]', log: '/d/fix-archive.log' })),
    'The archive script failed in fix: it ran past 2 minutes. Log: /d/fix-archive.log',
  );
  assert.equal(lastWords('a\n' + 'x'.repeat(300) + '\n[exit 2]').length, 120);
});
