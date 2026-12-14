import test from 'node:test';
import assert from 'node:assert/strict';
import { isHarness, onEdgeLine, promptHistory, recallStep } from '../src/nebula/promptHistory.ts';

const you = (text) => ({ kind: 'you', text });

test('the history is your prompts from the log, oldest first, without what a harness put in', () => {
  const entries = [
    you('fix the cart'),
    { kind: 'claude', text: 'Done.' },
    you('<system-reminder>The task tools…</system-reminder>'),
    you('  <command-name>/clear</command-name>'),
    you('<task-notification><status>completed</status></task-notification>'),
    you('[Request interrupted by user]'),
    you('Another Claude session sent a message: hi'),
    you('This session is being continued from a previous conversation that ran out of context.'),
    you('<channel source="slack">ping</channel>'),
    you('then run the tests'),
  ];
  assert.deepEqual(promptHistory(entries), ['fix the cart', 'then run the tests']);
});

test('a prompt that only looks like a tag is still yours', () => {
  assert.equal(isHarness('<div> is wrapping the button, fix it'), false);
  assert.equal(isHarness('No response requested.'), true);
  assert.equal(isHarness('no response is fine'), false);
});

test('back-to-back duplicates collapse, a repeat later on stays', () => {
  assert.deepEqual(promptHistory([you('continue'), you('continue '), you('commit'), you('continue')]), ['continue', 'commit', 'continue']);
});

test('a prompt the log cut short is left out', () => {
  assert.deepEqual(promptHistory([you('x'.repeat(8000) + '…'), you('short')]), ['short']);
});

test('↑ from an empty box brings back the newest, then older, and stops at the oldest', () => {
  const h = ['one', 'two', 'three'];
  let s = recallStep(h, null, '', true);
  assert.deepEqual(s, { recall: { at: 2, text: 'three' }, draft: 'three' });
  s = recallStep(h, s.recall, s.draft, true);
  assert.deepEqual(s, { recall: { at: 1, text: 'two' }, draft: 'two' });
  s = recallStep(h, s.recall, s.draft, true);
  assert.equal(s.draft, 'one');
  assert.equal(recallStep(h, s.recall, s.draft, true), null);
});

test('↓ goes newer, and past the newest empties the box', () => {
  const h = ['one', 'two'];
  const s = recallStep(h, { at: 0, text: 'one' }, 'one', false);
  assert.deepEqual(s, { recall: { at: 1, text: 'two' }, draft: 'two' });
  assert.deepEqual(recallStep(h, s.recall, s.draft, false), { recall: null, draft: '' });
});

test('only from an empty box, and editing what came back ends the recall', () => {
  const h = ['one', 'two'];
  assert.equal(recallStep(h, null, 'typing', true), null);
  assert.equal(recallStep(h, null, '', false), null);
  assert.equal(recallStep(h, { at: 1, text: 'two' }, 'two and more', true), null);
  assert.equal(recallStep([], null, '', true), null);
});

test('a recall finds its place again when the list moved under it', () => {
  // The log's oldest prompt was let go: "two" is now at 0.
  assert.deepEqual(recallStep(['two', 'three'], { at: 1, text: 'two' }, 'two', false), { recall: { at: 1, text: 'three' }, draft: 'three' });
});

test('↑ counts on the first line and ↓ on the last, with nothing selected', () => {
  assert.equal(onEdgeLine('one\ntwo', 2, 2, true), true);
  assert.equal(onEdgeLine('one\ntwo', 5, 5, true), false);
  assert.equal(onEdgeLine('one\ntwo', 5, 5, false), true);
  assert.equal(onEdgeLine('one\ntwo', 2, 2, false), false);
  assert.equal(onEdgeLine('one', 0, 3, true), false);
  assert.equal(onEdgeLine('', 0, 0, true), true);
});
