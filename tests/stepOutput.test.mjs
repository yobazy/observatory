import test from 'node:test';
import assert from 'node:assert/strict';
import { hasOutput, partialNote, sizeLabel } from '../src/nebula/stepOutput.ts';

test('a cut output says how much of it shows', () => {
  assert.equal(partialNote({ text: 'x'.repeat(4 * 1024 * 1024), total: 12_900_000, cut: true }), 'Showing the first 4 MB of 12 MB.');
  assert.equal(partialNote({ text: 'é'.repeat(600), total: 5000, cut: true }), 'Showing the first 1 KB of 5 KB.', 'counted in bytes, as the app cut it');
  assert.equal(partialNote({ text: 'all of it', total: 9, cut: false }), null);
  assert.equal(sizeLabel(1), '1 byte');
  assert.equal(sizeLabel(812), '812 bytes');
  assert.equal(sizeLabel(4.25 * 1024 * 1024), '4.3 MB');
});

test('only a call that came back, with an id, has output to ask for', () => {
  const s = (tool, ok = true, id = 'toolu_1') => ({ tool, target: '', ok, id });
  assert.equal(hasOutput(s('Bash')), true);
  assert.equal(hasOutput(s('Read', false)), true, 'a failure has more than its tail');
  assert.equal(hasOutput(s('mcp__github__get_issue')), true);
  assert.equal(hasOutput(s('Bash', null)), false, 'still running');
  assert.equal(hasOutput({ tool: 'Bash', target: 'ls', ok: true }), false, 'a command you ran has no call id');
  assert.equal(hasOutput(s('Edit')), false, 'an edit shows its change');
  assert.equal(hasOutput(s('TodoWrite')), false);
  assert.equal(hasOutput(s('Agent')), false, 'a subagent opens its own thread');
});
