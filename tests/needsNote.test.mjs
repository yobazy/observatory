// What a Needs you with no numbered decision says, and a task's DONE line
// (src/nebula/needsNote.ts), read through the card.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyNote } from '../src/nebula/needsNote.ts';
import { pendingCard } from '../src/nebula/openDecisions.ts';
import { asksYou, readCard } from '../src/nebula/replycard.ts';

const card = (note, end = '') => readCard(`**The fix is up.**\n\n**Needs you**\n${note}${end}`);

test('nothing now, and what happens without you, asks you nothing', () => {
  for (const note of [
    'Nothing now. The reviewer on pc merges it once its review passes.',
    "Nothing. I'm watching the checks.",
    'Nothing now. The reviewer will merge it after CI.',
    'Nothing now. A reviewer on pc merges it once the checks are green.',
    'Nothing for now. CI is running. Once it passes, the reviewer picks it up.',
    'None needed. It’s on its way to main.',
  ]) {
    assert.equal(asksYou(card(note)), false, note);
    assert.equal(pendingCard([{ n: 0, kind: 'you', text: 'go' }, { n: 1, kind: 'claude', text: `**Up.**\n\n**Needs you**\n${note}` }]), null, note);
  }
});

test('one that leaves something to you still asks', () => {
  for (const note of [
    "Nothing until you've tried it.",
    'Nothing now. Try it on your phone when you can.',
    'Nothing now. Approve the pull request.',
    'Nothing yet, but confirm the API key',
    'Nothing now. The build is up, unless the key is wrong.',
    'Nothing now. The old one goes. Shall I delete it?',
    'Nothing now. The two left:\n- Sign in on the Mac',
    'Nothing now. The build is up.\n\nSign in on the Mac.',
    'Nothing now. I need the API key before I can go on.',
    'Nothing yet. I need a decision on the schema before continuing.',
    'Nothing now. Once the key is in .env, tell me.',
    'Nothing now. The deploy failed and needs a token from the dashboard.',
    'Nothing now. This needs a sign-in on the Mac.',
    'Nothing now. #12 is blocked until someone approves it.',
    "Nothing now. It can't merge without an approving review.",
    "Nothing now. I'll wait for a go-ahead before deleting the old table.",
    'Nothing. The PR is labelled hold, so it waits for a manual try on the phone.',
    'Nothing now. The old table is still there.',
    'Nothing now. Once this merges, update the phone app.',
    'Nothing now. Once it lands, run `scripts/release.sh` on the Mac.',
    'Nothing now. The PR is ready to merge.',
    'Nothing now. When CI is green, merge it.',
    'Nothing now. The migration runs against prod, so review the SQL first.',
    'Nothing now. The checks are green, ready for review.',
    'Nothing now. This still has to be checked on the iPhone by hand, then merged.',
    'Nothing now. It is running on port 3000, so open it and take a look.',
    'Nothing now. CI is running, so merge it after.',
  ]) {
    assert.equal(emptyNote(note), false, note);
    assert.equal(asksYou(card(note)), true, note);
  }
});

test("a task's DONE line is told in Details, never as something it asks", () => {
  const end = '\n\n**🟠 Keep open: waiting on 1**\n\nDONE blocked: needs a key | evidence: #12 | blockers: no key';
  const c = card('1. Which key?  A old · B new', end);
  assert.equal(c.asks.length, 1);
  assert.equal(c.asksNote, '');
  assert.deepEqual(c.verdict, { tone: 'wait', text: 'Keep open: waiting on 1' });
  assert.equal(c.details, 'Told its lead blocked: needs a key · evidence: #12 · blockers: no key');
  // After its own Details, and in code.
  assert.equal(readCard('**Up.**\n\n**Details**\n- One\n\n`DONE done: fixed it`').details, '- One\n\nTold its lead done: fixed it');
  // The whole of a reply, one that's quoted in a block, or a sentence with the word in it, stays.
  assert.equal(readCard('DONE done: fixed it').body, 'DONE done: fixed it');
  assert.match(readCard('It says:\n\n```\nDONE done: fixed it\n```').body, /DONE done/);
  assert.match(readCard('**Up.**\n\nI am done: fixed it').body, /done: fixed/);
});
