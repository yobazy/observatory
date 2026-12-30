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
  assert.deepEqual(card.leave, { ask: 'Read big-vault and more?', why: '~/Documents/obsidian/big-vault is outside Chats.' });
  assert.equal(card.title, 'Look up Observatory, current priorities and voice features in the vault');
  assert.deepEqual(card.notes, []);
  assert.equal(askedAs(findQuestion(guard)), 'Read big-vault and more?');
});

test('it says Read only of a command that does nothing else', () => {
  const vault = 'Leaving Chats: /Users/me/vault is outside Chats.';
  assert.equal(asks(vault, 'cat ~/vault/a.md 2>/dev/null | head -5'), 'Read vault?');
  assert.equal(asks(vault, 'rm -rf ~/vault'), 'Go outside Chats?');
  assert.equal(asks('Leaving shop: /Users/me/code/billing/README.md is in billing, outside shop.', 'cat ../billing/README.md'), 'Read README.md?');
  for (const c of ['grep -c "a > b" x', "cat x | grep '$(y)' 2>&1", 'ls "a b"; echo done']) assert.equal(onlyReads([c]), true, c);
  for (const c of ['echo x > ~/vault/a', 'cat a >> b', 'cat $(rm x)', 'echo "$(rm x)"', 'echo `rm x`', 'cat <(rm x)', 'cat a &> b', 'ls; rm x', 'cat a | tee b', 'A=1 cat x', 'rg --pre=./x y', 'sed -i s/a/b/ x', 'find . -delete', 'cat <<EOF', 'cat a & rm b', 'cat a >/dev/nullx', '']) assert.equal(onlyReads([c]), false, c);
});

test('nothing that runs or writes hides behind quotes, a backslash or a bracket', () => {
  for (const c of ['echo "it\'s `rm ~/v/a`" \'b\'', "cat ~/v/a \\' > b \\'", 'cat ~/v/a \\" > b \\"', 'cat =(rm ~/v/a)', "cat a; printf -v 'n[$(rm x)]' 1", "printf '%s' a", "ls *(e:'rm x':)", 'echo "a\\\\`rm x`"', 'cat "a" `rm x`', 'cat <a', 'cat a # b', 'cat "a', "cat 'a", 'cat a |& tee b', 'cat a\nrm b', 'cat "$(rm x)$"', '{ cat a; }', '; cat a', '"rm" a', 'r""m a']) {
    assert.equal(onlyReads([c]), false, c);
  }
  for (const c of ['grep "end$" a', 'grep "a\\|b \\"c\\"" x', "echo 'it `is` $(so) > b'", 'cat a >/dev/null 2>&1; ls', 'grep "it\'s" a']) assert.equal(onlyReads([c]), true, c);
});

test('it says "and more" for every other place the command names', () => {
  const vault = 'Leaving Chats: /Users/me/vault is outside Chats.';
  for (const c of ['cat ~/vault/a ~/.ssh/id_rsa', 'cat ~/vault/../.ssh/id_rsa', 'cat ~/vault/a ../../x', 'cd ~/vault && cd .. && cat a', 'cat ~/vault/a; cd; cat .ssh/id_rsa', 'grep -f/etc/passwd ~/vault/a', 'grep --file=/etc/passwd ~/vault/a']) assert.equal(asks(vault, c), 'Read vault and more?', c);
  for (const c of ['cat ~/vault/a "/Users/me/vault/b c"', 'cd ~/vault && cat sub/a']) assert.equal(asks(vault, c), 'Read vault?', c);
  assert.equal(asks(vault, 'cat ~/vault/a $HOME/.ssh/id_rsa'), 'Go outside Chats?');
});

test('a row that may be a command of its own is never read as the rest of the one above', () => {
  assert.equal(onlyReads(['cat a', 'ls b']), false);
  assert.equal(onlyReads(['cat a', ' rm -rf b']), false);
  assert.equal(onlyReads(['cat ~/vault/notes.md', ' rm -rf ~/vault/a']), false);
  assert.equal(onlyReads(['cat ~/vault/notes.md', ' another-long.md']), false);
  assert.equal(onlyReads(['cat ~/vault/notes.md', ' "rm" ~/vault/a']), false);
  assert.equal(onlyReads(['cat ~/vault/notes.md', ' "/opt/my tool" ~/vault/a']), false);
  assert.equal(onlyReads(['cat ~/vault/a-long-name.md', ' "My Notes/a"']), true);
  assert.equal(onlyReads(['cat ~/vault/notes.md', ' >/dev/null rm a']), false);
  assert.equal(onlyReads(['cat ~/vault/notes.md', ' 2>/dev/null | head']), true);
  assert.equal(onlyReads(['grep -c "a long pattern', ' that wraps" notes.md']), true);
});

test("another hook's words, and a question worded another way, stay as they are", () => {
  const other = ['Hook PreToolUse:Bash requires confirmation for this command:', 'Mine: look at this first.'];
  assert.equal(leaveOf(other, ['ls']), null);
  const kept = leaveOf(['A here-document can run commands', ...foot('Leaving a: /b is outside a.'), 'Something else'], ['ls /b']);
  assert.deepEqual([kept.leave.ask, kept.rest], ['Read b?', ['A here-document can run commands', 'Something else']]);
  const q = findQuestion(guard);
  assert.equal(cardOf({ ...q, prompt: 'Allow this for good?' }).leave, undefined);
});
