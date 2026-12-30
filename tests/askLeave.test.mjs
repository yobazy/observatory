import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findQuestion } from '../src/nebula/question.ts';
import { cardOf } from '../src/nebula/askCard.ts';
import { askedAs } from '../src/nebula/askWords.ts';
import { leaveOf, onlyReads } from '../src/nebula/askLeave.ts';

const guard = readFileSync(new URL('./fixtures/ask-panels/guard.txt', import.meta.url), 'utf8').trimEnd().split('\n');
const foot = (said) => ['Hook PreToolUse:Bash requires confirmation for this command:', `Observatory: ${said} For work outside this thread's project, ask the top lead: nebula ask Lead "<what you need>". [settings] settings.json to update hooks`];
const asks = (said, ...command) => leaveOf(foot(said), command)?.leave.ask;

test("the project guard's ask is one question, with none of the hook's words", () => {
  const card = cardOf(findQuestion(guard));
  // It lists ~/Programming too, which the guard doesn't say.
  assert.deepEqual(card.leave, { ask: 'Read baz-vault and more?', why: '~/Documents/obsidian/baz-vault is outside Chats.' });
  assert.equal(card.title, 'Look up Observatory, current priorities and voice features in the vault');
  assert.deepEqual(card.notes, []);
  assert.equal(askedAs(findQuestion(guard)), 'Read baz-vault and more?');
});

test('it says Read only of a command that does nothing else', () => {
  const vault = 'Leaving Chats: /Users/me/vault is outside Chats.';
  assert.equal(asks(vault, 'cat ~/vault/a.md 2>/dev/null | head -5'), 'Read vault?');
  assert.equal(asks(vault, 'rm -rf ~/vault'), 'Go outside Chats?');
  assert.equal(asks('Leaving shop: /Users/me/code/billing/README.md is in billing, outside shop.', 'cat ../billing/README.md'), 'Read README.md?');
  for (const c of ['grep -c "a > b" x', "cat x | grep '$(y)' 2>&1", 'ls "a b"; echo done']) assert.equal(onlyReads([c]), true, c);
  for (const c of ['echo x > ~/vault/a', 'cat a >> b', 'cat $(rm x)', 'echo "$(rm x)"', 'echo `rm x`', 'cat <(rm x)', 'cat a &> b', 'ls; rm x', 'cat a | tee b', 'A=1 cat x', 'rg --pre=./x y', 'sed -i s/a/b/ x', 'find . -delete', 'cat <<EOF', 'cat a & rm b', 'cat a >/dev/nullx', '']) assert.equal(onlyReads([c]), false, c);
});

test('a row that may be a command of its own is never read as the rest of the one above', () => {
  assert.equal(onlyReads(['cat a', 'ls b']), false);
  assert.equal(onlyReads(['cat a', ' rm -rf b']), false);
  assert.equal(onlyReads(['cat a-long-name.md', ' another-long.md']), true);
});

test("another hook's words, and a question worded another way, stay as they are", () => {
  const other = ['Hook PreToolUse:Bash requires confirmation for this command:', 'Mine: look at this first.'];
  assert.equal(leaveOf(other, ['ls']), null);
  const kept = leaveOf(['A here-document can run commands', ...foot('Leaving a: /b is outside a.'), 'Something else'], ['ls /b']);
  assert.deepEqual([kept.leave.ask, kept.rest], ['Read b?', ['A here-document can run commands', 'Something else']]);
  const q = findQuestion(guard);
  assert.equal(cardOf({ ...q, prompt: 'Allow this for good?' }).leave, undefined);
});
