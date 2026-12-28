// An answer from Decisions to its thread (answerOut.ts): typed once, and "sent"
// only when the thread's log shows it. Once typed, it's never called "not sent" on a guess.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterRestart, confirm, CONFIRM_MS, fromQueue, handOver, lastSaid, lookAgain, promptHolds, STUCK, stillTyped, traceOf, UNREADABLE } from '../src/nebula/answerOut.ts';

const TEXT = '1 B. tighten the hero';
const h = (over = {}) => ({ id: 'h1', agent: 'a', text: TEXT, phase: 'sending', at: 1000, ...over });
/** What the app remembers of one that was typed and not confirmed. */
const typedOf = (x) => ({ text: x.text, before: x.before });
const you = (n, text) => ({ n, kind: 'you', text });
/** A thread that logs what's typed, unless told otherwise. */
function rig() {
  const log = { phases: [], sends: 0 };
  const thread = { log: { session: 's1', entries: [you(1, 'hello'), { n: 2, kind: 'claude', text: 'Which?' }] }, prompt: ['> '], takes: true, queue: {} };
  let t = 1000;
  const io = {
    of: h(),
    send: async () => {
      log.sends++;
      if (thread.takes) thread.log.entries = [...thread.log.entries, you(thread.log.entries.at(-1).n + 1, io.of.text)];
      return null;
    },
    look: async (_, text) => traceOf(text, thread.log, thread.prompt),
    inQueue: (_, id) => thread.queue[id] ?? null,
    now: () => t,
    wait: async (ms) => void (t += ms),
    put: (x) => log.phases.push(x.phase),
  };
  const go = (over, prior) => handOver((io.of = h(over)), io, prior);
  return { io, log, thread, go };
}

test('it goes once, and is sent once the log has it', async () => {
  const { go, log } = rig();
  assert.equal((await go()).phase, 'sent');
  assert.deepEqual([log.sends, log.phases], [1, ['sending', 'sending', 'confirming', 'sent']]);
});

test('typed and never shown, it is unknown when its time is up, and says so', async () => {
  const r = rig();
  r.thread.takes = false;
  const got = await r.go();
  assert.deepEqual([got.phase, got.why], ['unknown', "It isn't in the thread's conversation"]);
  assert.ok(r.io.now() >= 1000 + CONFIRM_MS);
});

test('one that shows up later is sent, without going again', async () => {
  const r = rig();
  r.thread.takes = false;
  const got = await r.go();
  r.thread.log.entries = [...r.thread.log.entries, you(3, TEXT)];
  assert.deepEqual([(await lookAgain(got, r.io)).phase, r.log.sends], ['sent', 1]);
});

test('with its thread unreadable, nothing is typed', async () => {
  const r = rig();
  r.thread.log = null;
  const got = await r.go();
  assert.deepEqual([got.phase, got.why, r.log.sends], ['failed', UNREADABLE, 0]);
});

test('a send that breaks off may have typed it: unknown, with why, or sent when the log has it', async () => {
  const r = rig();
  const type = r.io.send;
  r.io.send = async () => { throw new Error('link dropped'); };
  const got = await r.go();
  assert.deepEqual([got.phase, got.why], ['unknown', 'link dropped']);
  r.io.send = async () => (await type(), Promise.reject(new Error('link dropped')));
  assert.equal((await r.go()).phase, 'sent');
});

test('the same answer said earlier is no proof of this one', async () => {
  const r = rig();
  r.thread.takes = false;
  r.thread.log.entries = [you(1, '1 B'), { n: 2, kind: 'claude', text: 'And now?' }];
  assert.equal((await r.go({ text: '1 B' })).phase, 'unknown');
});

test('nothing is typed on top of words stuck at the prompt, till they are cleared', async () => {
  const r = rig();
  const type = r.io.send;
  r.io.send = async () => (r.log.sends++, (r.thread.prompt = ['> 1 B']), null);
  const got = await r.go({ text: '1 B' });
  assert.deepEqual([got.phase, got.why], ['unknown', "It's typed at the thread's prompt, and not sent"]);
  const prior = typedOf(got);
  assert.equal(stillTyped(prior, await r.io.look('a', prior.text)), true);
  for (const text of ['1 B', '1 A']) {
    const again = await r.go({ text }, prior);
    assert.deepEqual([again.phase, again.why], ['failed', STUCK]);
  }
  assert.equal(r.log.sends, 1);
  Object.assign(r.thread, { prompt: ['> '], takes: true });
  r.io.send = type;
  assert.equal((await r.go({ text: '1 A' }, prior)).phase, 'sent');
});

test('sending again first looks for the earlier one, and does not type it twice', async () => {
  const r = rig();
  r.thread.takes = false;
  const prior = typedOf(await r.go());
  r.thread.log.entries = [...r.thread.log.entries, you(3, TEXT)];
  assert.deepEqual([(await r.go({}, prior)).phase, r.log.sends], ['sent', 1]);
});

test('the same words to an earlier question, landing late, are no answer to this one: they go', async () => {
  const r = rig();
  r.thread.takes = false;
  const prior = { ...typedOf(await r.go({ on: 'prompt 1' })), on: 'prompt 1' };
  r.thread.log.entries = [...r.thread.log.entries, you(3, TEXT)];
  r.thread.takes = true;
  assert.deepEqual([(await r.go({ on: 'prompt 2' }, prior)).phase, r.log.sends], ['sent', 2]);
});

test('a command is sent once typed, though the log never has it', async () => {
  for (const text of ['/compact', '! git status', 'exit']) {
    const r = rig();
    r.thread.takes = false;
    assert.deepEqual([(await r.go({ text })).phase, r.log.sends, r.io.now()], ['sent', 1, 1000], text);
  }
});

test('a command still at the prompt has not gone', async () => {
  const r = rig();
  r.io.send = async () => ((r.thread.prompt = ['> /compact']), null);
  const got = await r.go({ text: '/compact' });
  assert.deepEqual([got.phase, got.why], ['unknown', "It's typed at the thread's prompt, and not sent"]);
});

test('a command whose sending broke off is not called sent', async () => {
  const r = rig();
  r.io.send = async () => { throw new Error('link dropped'); };
  const got = await r.go({ text: '/compact' });
  assert.deepEqual([got.phase, got.why], ['unknown', 'link dropped']);
});

test('a command that waited in the queue is sent once it leaves', async () => {
  const r = rig();
  assert.equal((await confirm(h({ text: '/compact', phase: 'queued', queued: 'q1', before: { session: 's1', n: 2 } }), r.io)).phase, 'sent');
});

test('another log than the one it was typed into proves nothing: it may be a copy', async () => {
  const r = rig();
  r.io.send = async () => ((r.thread.log = { session: 's2', entries: [you(8, TEXT)] }), null);
  assert.equal((await r.go()).phase, 'unknown');
});

test('in the thread’s queue it waits there, and is looked for once it leaves', async () => {
  const r = rig();
  r.thread.queue = { q1: TEXT };
  r.io.send = async () => ({ queued: 'q1' });
  const got = await r.go();
  assert.deepEqual([got.phase, got.queued, fromQueue(got, r.io)], ['queued', 'q1', null]);
  r.thread.queue = {};
  assert.equal(fromQueue(got, r.io), 'left');
  r.thread.log.entries = [...r.thread.log.entries, you(3, TEXT)];
  assert.equal((await confirm(got, r.io)).phase, 'sent');
});

test('edited in the queue, it is looked for as you left it', async () => {
  const r = rig();
  r.thread.queue = { q1: '1 A instead' };
  assert.equal(fromQueue(h({ phase: 'queued', queued: 'q1' }), r.io).text, '1 A instead');
});

test('back in the queue because its thread did not take it, it waits again', async () => {
  const r = rig();
  r.thread.queue = { q1: TEXT };
  assert.equal(fromQueue(h({ phase: 'confirming', queued: 'q1' }), r.io).phase, 'queued');
});

test('after a restart, one that may have been typed is unknown, one that was not has failed, and a queued one still waits', () => {
  const before = { session: 's1', n: 2 };
  assert.equal(afterRestart(h({ phase: 'sending' })).phase, 'failed');
  assert.equal(afterRestart(h({ phase: 'sending', before })).phase, 'unknown');
  assert.equal(afterRestart(h({ phase: 'confirming', before })).phase, 'unknown');
  assert.equal(afterRestart(h({ phase: 'queued', before })).phase, 'queued');
});

test('the message is known in a log through wrapping, clipping and added lines, and only as words of its own', () => {
  assert.equal(lastSaid([you(4, '1 B. tighten\nthe hero'), { n: 5, kind: 'claude', text: TEXT }], TEXT), 4);
  assert.equal(lastSaid([you(1, 'ship v1 Beta'), you(2, '11 B')], '1 B'), -1);
  assert.equal(lastSaid([you(1, '1 B. (yes) $5?\n\nAdded line')], '1 B. (yes) $5?'), 1);
  const long = 'word '.repeat(2000).trim();
  assert.equal(lastSaid([you(1, long.slice(0, 8000) + '…')], long), 1);
});

test('a prompt line that holds it is seen, folded too', () => {
  assert.equal(promptHolds(['│ > 1 B. tighten the', '│ hero            │'], TEXT), true);
  assert.equal(promptHolds(['> '], TEXT), false);
  // A footer under a box with no rules isn't what you typed.
  const codex = (line) => [line, '', '  gpt default · ~/observatory', '  ← for agents'];
  assert.deepEqual([promptHolds(codex('› '), 'agents'), promptHolds(codex('› agents'), 'agents'), promptHolds(['  ┃', '  ┃  1 B', '  ┃'], '1 B')], [false, true, true]);
  assert.equal(promptHolds(['› 1 B', '', '  now', '', '  gpt'], '1 B\n\nnow'), true);
  for (const fold of ['[Pasted text #1 +3 lines]', '[Pasted Content 900 chars]', '[Pasted ~6 lines]']) assert.equal(promptHolds(['> ' + fold], 'x\n'.repeat(6)), true);
  assert.equal(promptHolds(['> [Pasted text #1 +3 lines]'], '1 B'), false);
});
