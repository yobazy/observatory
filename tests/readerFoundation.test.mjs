import test from 'node:test';
import assert from 'node:assert/strict';
import { textCache } from '../src/nebula/textCache.ts';
import { merge, sameEntry } from '../src/nebula/transcript.ts';
import { LOG_GONE, NO_CONVERSATION, NOTHING_SAID, readError, readerView } from '../src/nebula/readerView.ts';
import { readCard } from '../src/nebula/replycard.ts';

test('a cached function runs once per text, and lets go of the least recently used past its size', () => {
  const ran = [];
  const upper = textCache((t) => {
    ran.push(t);
    return { said: t.toUpperCase() };
  }, 2);
  const a = upper('a');
  assert.equal(upper('a'), a);
  upper('b');
  upper('a'); // a is the most recent now, so b goes next
  upper('c');
  upper('a');
  upper('b');
  assert.deepEqual(ran, ['a', 'b', 'c', 'b']);
});

test('a reply read as a card twice is the same card, not read again', () => {
  const text = '**Done.**\n\n**Needs you**\n1. Ship it?  A yes · B no';
  assert.equal(readCard(text), readCard(['**Done.**', '', '**Needs you**', '1. Ship it?  A yes · B no'].join('\n')));
});

const entry = (n, over = {}) => ({ n, kind: 'claude', text: `reply ${n}`, at: 100 + n, steps: [], ...over });
const steps = (n, oks) => entry(n, { kind: 'steps', text: '', steps: oks.map((ok, i) => ({ tool: 'Bash', target: `cmd ${i}`, ok })) });

test('a read that changes nothing hands back the very list on screen', () => {
  const prev = [entry(0), entry(1), steps(2, [true, null])];
  // A poll reads the last entry again, as fresh objects from the wire.
  const again = merge(prev, [steps(2, [true, null])], 0);
  assert.equal(again, prev);
});

test('a read that changes the last entry keeps every other entry as the object it was', () => {
  const prev = [entry(0), entry(1), steps(2, [true, null])];
  const next = merge(prev, [steps(2, [true, true]), entry(3)], 0);
  assert.notEqual(next, prev);
  assert.equal(next[0], prev[0]);
  assert.equal(next[1], prev[1]);
  assert.notEqual(next[2], prev[2]);
  assert.deepEqual(next.map((e) => e.n), [0, 1, 2, 3]);
  assert.deepEqual(next[2].steps.map((s) => s.ok), [true, true]);
});

test('entries dropped off the front go, and the rest keep their objects', () => {
  const prev = [entry(0), entry(1), entry(2)];
  const next = merge(prev, [entry(2)], 1);
  assert.deepEqual(next.map((e) => e.n), [1, 2]);
  assert.equal(next[0], prev[1]);
  assert.equal(next[1], prev[2]);
});

test('an entry differs when its text, a step result, its thinking or a subagent report does', () => {
  assert.equal(sameEntry(entry(1), entry(1)), true);
  assert.equal(sameEntry(entry(1), entry(1, { text: 'reply 1, longer' })), false);
  assert.equal(sameEntry(steps(2, [null]), steps(2, [false])), false);
  assert.equal(sameEntry(entry(1, { thought: { text: 'hm', secs: 2 } }), entry(1, { thought: { text: 'hm', secs: 3 } })), false);
  const sub = (tokens) => entry(4, { kind: 'steps', text: '', steps: [{ tool: 'Agent', target: 'look', ok: null, id: 't1', agent: { tokens } }] });
  assert.equal(sameEntry(sub(10), sub(10)), true);
  assert.equal(sameEntry(sub(10), sub(20)), false);
});

const read = (over = {}) => ({ session: true, entries: null, missing: false, error: null, waited: 0, ran: true, ...over });

test('a fast read paints nothing; a slow one says it is reading after 250 ms', () => {
  assert.deepEqual(readerView(read({ waited: 120 })), { kind: 'loading', cue: false });
  assert.deepEqual(readerView(read({ waited: 250 })), { kind: 'loading', cue: true });
});

test('a failed read with nothing on screen shows its reason; with entries on screen they stay, with a note', () => {
  assert.deepEqual(readerView(read({ error: 'Permission denied' })), { kind: 'error', reason: 'Permission denied' });
  assert.deepEqual(readerView(read({ entries: 12, error: 'Permission denied' })), {
    kind: 'ready',
    note: "Couldn't read what's new: Permission denied. Retrying.",
  });
  // The app's own reason already says it couldn't read: said once.
  assert.deepEqual(readerView(read({ entries: 12, error: "Couldn't read its log: Permission denied (os error 13)" })), {
    kind: 'ready',
    note: "Couldn't read its log: Permission denied (os error 13). Retrying.",
  });
});

test('a thread with no session or no log says so instead of spinning', () => {
  assert.deepEqual(readerView(read({ session: false })), { kind: 'empty', line: NO_CONVERSATION });
  assert.deepEqual(readerView(read({ missing: true })), { kind: 'empty', line: LOG_GONE });
  // A thread that never ran hasn't written its log yet.
  assert.deepEqual(readerView(read({ missing: true, ran: false })), { kind: 'empty', line: NO_CONVERSATION });
  assert.deepEqual(readerView(read({ entries: 0 })), { kind: 'empty', line: NOTHING_SAID });
  assert.deepEqual(readerView(read({ entries: 3, missing: true })), { kind: 'ready', note: `${LOG_GONE} What's here was read before it went.` });
  assert.deepEqual(readerView(read({ entries: 3 })), { kind: 'ready', note: null });
});

test('a read error reads as the end of a sentence, whatever shape it came in', () => {
  assert.equal(readError("Couldn't read its log: Permission denied (os error 13)."), "Couldn't read its log: Permission denied (os error 13)");
  assert.equal(readError(new Error('timed out')), 'timed out');
  assert.equal(readError(undefined), "the app couldn't read it");
});
