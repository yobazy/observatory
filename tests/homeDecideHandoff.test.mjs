// Sending from Home: once, to the question you saw, and "sent" only when the
// thread shows it. Every way it goes wrong keeps the answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterRestart, AT_PROMPT, handOff, lookAgain, promptHolds, timesSaid, traceOf } from '../src/nebula/home/handoff.ts';
import { NotNow } from '../src/nebula/sendClaims.ts';

const shown = (over = {}) => ({ of: 'q1', n: 3, asks: [], pics: {}, ...over });
const h = (over = {}) => ({ id: 'h1', key: 'a|q1', agent: 'a', text: '1 B. tighten the hero', shown: shown(), phase: 'checking', at: 1000, ...over });
function rig(over = {}) {
  const log = { phases: [], sends: [], claims: new Set() };
  let t = 1000;
  const io = {
    asks: async () => ({ state: 'asks', shown: shown() }),
    cant: () => null,
    send: async (agent, text) => (log.sends.push([agent, text]), 'sent'),
    look: async () => ({ logged: log.sends.length, atPrompt: false, status: { status: 'finished', at: 500 } }),
    claim: (a) => !log.claims.has(a) && !!log.claims.add(a),
    release: (a) => void log.claims.delete(a),
    now: () => t,
    wait: async (ms) => void (t += ms),
    put: (x) => log.phases.push(x.phase),
    ...over,
  };
  return { io, log };
}

test('it goes once, to its own thread, and is sent once the log has it', async () => {
  const { io, log } = rig();
  assert.equal((await handOff(h(), io)).phase, 'sent');
  assert.deepEqual(log.sends, [['a', '1 B. tighten the hero']]);
  assert.deepEqual(log.phases, ['checking', 'sending', 'confirming', 'sent']);
  assert.equal(log.claims.size, 0);
});

test('a turn that starts after typing confirms it too; one from before does not', async () => {
  const look = (at) => async () => ({ logged: null, atPrompt: false, status: { status: 'running', at } });
  assert.equal((await handOff(h(), rig({ look: look(1000) }).io)).phase, 'sent');
  assert.equal((await handOff(h(), rig({ look: look(900) }).io)).phase, 'unknown');
  // Not while the words still sit at its prompt.
  const sits = async () => ({ logged: 0, atPrompt: true, status: { status: 'running', at: 1000 } });
  assert.deepEqual([(await handOff(h(), rig({ look: sits }).io)).why], [AT_PROMPT]);
});

test('a turn about something else, later, never passes for its arrival', async () => {
  // You cleared the prompt and typed something else, or took it off the queue.
  {
    const phase = 'unknown';
    const { io } = rig({ look: async () => ({ logged: 0, atPrompt: false, status: { status: 'running', at: 9000 } }) });
    assert.equal((await lookAgain(h({ phase, typedAt: 1000, before: 0 }), io)).phase, 'failed');
    // Its log can't say: no telling, not sent.
    const blind = rig({ look: async () => ({ logged: null, atPrompt: false, status: { status: 'running', at: 9000 } }) });
    assert.equal((await lookAgain(h({ phase, typedAt: 1000 }), blind.io)).phase, 'unknown');
  }
});

test('one its log is a moment behind on is not called failed: not there has to hold', async () => {
  let looks = 0;
  const { io, log } = rig({ look: async () => ({ logged: looks++ ? 1 : 0, atPrompt: false, status: null }) });
  assert.equal((await lookAgain(h({ phase: 'unknown' }), io)).phase, 'sent');
  assert.deepEqual(log.phases, ['sent']);
});

test('trying again looks for the first try before typing it twice', async () => {
  const tried = h({ typedAt: 500, before: 0 });
  for (const [seen, phase] of [
    [{ logged: 1 }, 'sent'],
    [{ atPrompt: true }, 'unknown'],
  ]) {
    const { io, log } = rig({ look: async () => ({ logged: 0, atPrompt: false, status: null, ...seen }) });
    assert.equal((await handOff(tried, io)).phase, phase);
    assert.deepEqual(log.sends, []);
  }
});

test('the same answer said earlier in the thread is no proof of this one', async () => {
  const r = rig({ look: async () => ({ logged: 1, atPrompt: false, status: null }) });
  assert.equal((await handOff(h(), r.io)).phase, 'unknown');
});

test('nothing goes when the question changed, was redrawn, asked again, answered elsewhere, or cannot be read', async () => {
  for (const [asks, phase] of [
    [{ state: 'asks', shown: shown({ of: 'q2' }) }, 'changed'],
    [{ state: 'asks', shown: shown({ n: 5 }) }, 'changed'],
    [{ state: 'asks', shown: shown({ pics: { '/b.png': 9 } }) }, 'changed'],
    [{ state: 'nothing' }, 'elsewhere'],
    [{ state: 'unreadable' }, 'failed'],
  ]) {
    const { io, log } = rig({ asks: async () => asks });
    assert.equal((await handOff(h({ shown: shown({ pics: { '/b.png': 8 } }) }), io)).phase, phase);
    assert.deepEqual(log.sends, []);
  }
});

test('nothing goes when its machine is away, also when it went during the check', async () => {
  const one = rig({ cant: () => 'pc is away' });
  assert.deepEqual([(await handOff(h(), one.io)).phase, one.log.sends.length], ['failed', 0]);
  let n = 0;
  const two = rig({ cant: () => (n++ ? 'pc is away' : null) });
  assert.deepEqual([(await handOff(h(), two.io)).phase, two.log.sends.length], ['failed', 0]);
});

test('a second send while the first is out does nothing', async () => {
  const { io, log } = rig();
  await Promise.all([handOff(h(), io), handOff(h({ id: 'h2' }), io)]);
  assert.equal(log.sends.length, 1);
});

test('a send that fails is called failed only when the thread surely lacks it', async () => {
  const send = async () => {
    throw new Error('link dropped');
  };
  const look = (over) => async () => ({ logged: 0, atPrompt: false, status: null, ...over });
  const gone = await handOff(h(), rig({ send, look: look() }).io);
  assert.deepEqual([gone.phase, gone.why], ['failed', 'link dropped']);
  assert.equal((await handOff(h(), rig({ send, look: look({ logged: null }) }).io)).phase, 'unknown');
  const typed = await handOff(h(), rig({ send, look: look({ atPrompt: true }) }).io);
  assert.deepEqual([typed.phase, typed.why], ['unknown', AT_PROMPT]);
});

test('no sign of it in time is unknown, and looking again settles it without sending', async () => {
  const { io, log } = rig({ look: async () => ({ logged: 0, atPrompt: false, status: null }) });
  const lost = await handOff(h(), io);
  assert.equal(lost.phase, 'unknown');
  assert.equal((await lookAgain(lost, io)).phase, 'failed');
  assert.equal((await lookAgain(lost, { ...io, look: async () => ({ logged: 1, atPrompt: false, status: null }) })).phase, 'sent');
  assert.equal((await lookAgain(lost, { ...io, look: async () => { throw new Error(); } })).phase, 'unknown');
  assert.equal(log.sends.length, 1);
});

test('a thread that cannot take it now gets nothing, and it is not left to go later', async () => {
  const { io } = rig({ send: async () => { throw new NotNow('The thread is stopped at its usage limit'); } });
  const got = await handOff(h(), io);
  assert.deepEqual([got.phase, got.why, io.now()], ['failed', 'The thread is stopped at its usage limit', 1000]);
});

test('a turn about something else within the wait is no proof when the log can be read', async () => {
  const { io } = rig({ look: async () => ({ logged: 0, atPrompt: false, status: { status: 'running', at: 6000 } }) });
  assert.equal((await handOff(h(), io)).phase, 'unknown');
});

test('the same answer sent before does not hide one stuck at the prompt, so it is typed once', async () => {
  const entries = [{ kind: 'you', text: '1 B' }];
  let prompt = '> ';
  const { io, log } = rig({ look: async (_, text) => traceOf(text, entries, [prompt], { status: 'finished', at: 500 }) });
  // Enter is swallowed: the words stay at the prompt.
  io.send = async (agent, text) => { log.sends.push(text); prompt += text; };
  const got = await handOff(h({ text: '1 B' }), io);
  assert.deepEqual([got.phase, got.why], ['unknown', AT_PROMPT]);
  assert.equal((await lookAgain(got, io)).phase, 'unknown');
  assert.equal((await handOff(got, io)).phase, 'unknown');
  assert.deepEqual(log.sends, ['1 B']);
  // You press Enter there yourself.
  prompt = '> ';
  entries.push({ kind: 'you', text: '1 B' });
  assert.equal((await lookAgain(got, io)).phase, 'sent');
});

test('a message longer than a log keeps is known by its start', () => {
  const long = 'word '.repeat(2000).trim();
  assert.equal(timesSaid([{ kind: 'you', text: long.slice(0, 8000) + '…' }], long), 1);
});

test('a screen that cannot be read is no proof it was not typed', async () => {
  const { io } = rig({ look: async () => ({ logged: 0, atPrompt: null, status: null }) });
  assert.equal((await lookAgain(h({ phase: 'unknown' }), io)).phase, 'unknown');
});

test('after a restart, one that was going may have gone', () => {
  assert.deepEqual(['checking', 'sending', 'confirming', 'sent', 'failed'].map((phase) => afterRestart(h({ phase })).phase), ['failed', 'unknown', 'unknown', 'sent', 'failed']);
});

test('the message is known through a terminal\'s wrapping, and a prompt line that holds it is seen', () => {
  assert.equal(timesSaid([{ kind: 'you', text: '1 B. tighten\nthe hero' }, { kind: 'claude', text: '1 B. tighten the hero' }], '1 B. tighten the hero'), 1);
  assert.equal(timesSaid([{ kind: 'you', text: 'ship v1 Beta' }, { kind: 'you', text: '11 B' }], '1 B'), 0);
  assert.equal(timesSaid([{ kind: 'you', text: '1 B' }, { kind: 'you', text: '1 B. (yes) $5?\n\nAdded line' }], '1 B'), 2);
  assert.equal(timesSaid([{ kind: 'you', text: '1 B. (yes) $5?' }], '1 B. (yes) $5?'), 1);
  assert.equal(promptHolds(['> [Pasted Content 900 chars]'], 'x'.repeat(900)), true);
  assert.equal(promptHolds(['│ > 1 B. tighten the', '│ hero            │'], '1 B. tighten the hero'), true);
  assert.equal(promptHolds(['> '], '1 B. tighten the hero'), false);
  assert.equal(promptHolds(['> [Pasted text #1 +3 lines]'], '1 B. tighten\nthe hero'), true);
  assert.equal(promptHolds(['> [Pasted text #1 +3 lines]'], '1 B'), false);
});
