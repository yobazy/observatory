import test from 'node:test';
import assert from 'node:assert/strict';
import { askLine } from '../src/nebula/askLine.ts';
import { CUT } from '../src/nebula/tallPrompt.ts';

test('a prompt\'s row names the command or the file it asks about', () => {
  assert.equal(askLine({ prompt: 'Do you want to proceed?', detail: ['Bash command', '', '  npm publish --tag next', '', '  Publish the build'] }), 'npm publish --tag next');
  // The command, not what it's said to be for; and never the middle of a script.
  assert.equal(askLine({ prompt: 'Do you want to proceed?', detail: ['Bash command', 'Rewrite the header copy', '', 'python3 x.py'] }), 'python3 x.py');
  assert.equal(askLine({ prompt: 'Do you want to proceed?', detail: [CUT, "r('old-41')"] }), 'A long command in its terminal');
  assert.equal(askLine({ prompt: 'Do you want to make this edit to sync.ts?' }), 'Do you want to make this edit to sync.ts?');
  assert.equal(askLine({ prompt: 'Which bus?', detail: ['☐ Bus  ☐ Food  ✔ Submit'] }), 'Which bus?');
  // With nothing named, the question as it is.
  assert.equal(askLine({ prompt: 'Do you want to proceed?', detail: ['Bash command'] }), 'Do you want to proceed?');
  assert.equal(askLine({ prompt: '' }), null);
  assert.equal(askLine(null), null);
});
