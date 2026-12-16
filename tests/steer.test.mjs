import test from 'node:test';
import assert from 'node:assert/strict';
import { cardSend, chordAction, chordPreview, moveQueued, sendAllBlock, sendAllText, sendTitle, steers } from '../src/nebula/steer.ts';

const idle = { working: false, canSend: true, interrupts: false, hasDraft: true, hasHead: false };
const working = { working: true, canSend: false, interrupts: false, hasDraft: true, hasHead: false };
const codexWorking = { ...working, interrupts: true };
// At its prompt with subagents out, or still starting, with something queued ahead.
const behind = { working: false, canSend: false, interrupts: false, hasDraft: true, hasHead: true };
const keys = (alt, shift = false, repeat = false) => ({ alt, shift, repeat });

test('the chord table: ↵ does the default and ⌥↵ the other, by what the agent is doing', () => {
  const table = [
    // state, ↵, ⌥↵
    [idle, { box: 'send' }, { box: 'send' }],
    [working, { box: 'queue' }, { box: 'steer' }],
    [codexWorking, { box: 'queue' }, { box: 'interrupt' }],
    [behind, { box: 'queue' }, { box: 'queue' }],
  ];
  for (const [state, plain, alt] of table) {
    assert.deepEqual(chordAction(state, keys(false)), plain);
    assert.deepEqual(chordAction(state, keys(true)), alt);
  }
});

test('a "/" or "!" line in the box stops the turn first rather than steering', () => {
  assert.deepEqual(chordAction({ ...working, command: true }, keys(true)), { box: 'interrupt' });
  assert.deepEqual(chordAction({ ...working, command: true }, keys(false)), { box: 'queue' });
  assert.equal(chordPreview({ ...working, command: true }), 'Interrupt & send');
});

test('⇧⌥↵ sends the first queued message, whatever is in the box', () => {
  assert.deepEqual(chordAction({ ...working, hasHead: true }, keys(true, true)), { head: 'steer' });
  assert.deepEqual(chordAction({ ...working, hasHead: true, hasDraft: false }, keys(true, true)), { head: 'steer' });
  assert.deepEqual(chordAction({ ...codexWorking, hasHead: true }, keys(true, true)), { head: 'interrupt' });
  assert.deepEqual(chordAction(behind, keys(true, true)), { head: 'send' });
  // A queued command only goes in at the prompt: mid-turn it stops the turn.
  assert.deepEqual(chordAction({ ...working, hasHead: true }, keys(true, true), true), { head: 'interrupt' });
  // Nothing queued: nothing to send.
  assert.equal(chordAction(working, keys(true, true)), null);
});

test('from an empty box ↵ does nothing and ⌥↵ sends the first queued message', () => {
  const empty = { ...working, hasDraft: false };
  assert.equal(chordAction(empty, keys(false)), null);
  assert.equal(chordAction(empty, keys(true)), null);
  assert.deepEqual(chordAction({ ...empty, hasHead: true }, keys(true)), { head: 'steer' });
});

test('a held key repeating does nothing, and ⇧↵ is left to the box', () => {
  assert.equal(chordAction({ ...working, hasHead: true }, keys(true, true, true)), null);
  assert.equal(chordAction(working, keys(true, false, true)), null);
  assert.equal(chordAction(idle, keys(false, false, true)), null);
  assert.equal(chordAction(idle, keys(false, true)), null);
});

test('holding ⌥ relabels Send with what ⌥↵ would do', () => {
  assert.equal(chordPreview(working), 'Steer');
  assert.equal(chordPreview(codexWorking), 'Interrupt & send');
  assert.equal(chordPreview(idle), null);
  assert.equal(chordPreview({ ...working, hasDraft: false, hasHead: true }), 'Steer queued');
  assert.equal(chordPreview({ ...codexWorking, hasDraft: false, hasHead: true }), 'Interrupt & send');
  assert.equal(chordPreview({ ...behind, hasDraft: false }), 'Send queued');
  assert.equal(chordPreview({ ...working, hasDraft: false }), null);
});

test("Send's tooltip spells the other way out", () => {
  assert.equal(sendTitle(working), 'Queue (↵). Shift-↵ for a new line. ⌥↵ to steer: it reads it at its next step');
  assert.equal(sendTitle(codexWorking), 'Queue (↵). Shift-↵ for a new line. ⌥↵ to interrupt & send');
  assert.equal(sendTitle(idle), 'Send (↵). Shift-↵ for a new line');
});

test("a queued message's Send now steers mid-turn, interrupts an agent that can't take it, and sends when idle", () => {
  assert.equal(cardSend({ working: true, interrupts: false }), 'steer');
  assert.equal(cardSend({ working: true, interrupts: true }), 'interrupt');
  assert.equal(cardSend({ working: false, interrupts: true }), 'send');
  assert.equal(cardSend({ working: true, interrupts: false }, true), 'interrupt');
  assert.equal(steers('claude'), true);
  assert.equal(steers('codex'), false);
});

test('a queued message moves, but not the one being sent, and nothing goes in front of it', () => {
  const q = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(moveQueued(q, 'c', 0).map((x) => x.id), ['c', 'a', 'b']);
  assert.deepEqual(moveQueued(q, 'a', 9).map((x) => x.id), ['b', 'c', 'a']);
  assert.equal(moveQueued(q, 'b', 1), null);
  assert.equal(moveQueued(q, 'zz', 0), null);
  assert.equal(moveQueued(q, 'a', 2, 'a'), null);
  assert.deepEqual(moveQueued(q, 'c', 0, 'a').map((x) => x.id), ['a', 'c', 'b']);
  assert.equal(moveQueued(q, 'b', 0, 'a'), null);
});

test('the queue goes as one message unless something in it has to go alone', () => {
  const now = 1_000;
  assert.equal(sendAllBlock([{ text: 'a' }, { text: 'b' }], false, now), null);
  assert.equal(sendAllText([{ text: 'run the tests ' }, { text: 'then commit' }]), 'run the tests\n\nthen commit');
  assert.equal(sendAllBlock([{ text: 'a' }], true, now), 'Finish editing the queued message before sending the queue.');
  assert.equal(sendAllBlock([{ text: 'continue', notBefore: 2_000 }], false, now), 'A queued message is held and must be sent on its own.');
  assert.equal(sendAllBlock([{ text: 'continue', notBefore: 500 }], false, now), null);
  assert.equal(sendAllBlock([{ text: '/compact' }, { text: 'b' }], false, now), 'Queued commands must be sent on their own.');
  assert.equal(sendAllBlock([{ text: '! npm test' }], false, now), 'Queued commands must be sent on their own.');
});
