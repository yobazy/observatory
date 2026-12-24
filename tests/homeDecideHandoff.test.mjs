// Sending from Home: once, to the question you saw, and "sent" only when the
// thread shows it. Once typed, it's never called "not sent" on a guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterRestart, AT_PROMPT, handOff, lastSaid, lookAgain, promptHolds, stillThere, STUCK, traceOf } from '../src/nebula/home/handoff.ts';
import { NotNow } from '../src/nebula/sendClaims.ts';

const TEXT = '1 B. tighten the hero';
const shown = (over = {}) => ({ of: 'q1', n: 3, asks: [], pics: {}, ...over });
const h = (over = {}) => ({ id: 'h1', key: 'a|q1', agent: 'a', text: TEXT, shown: shown(), phase: 'checking', at: 1000, ...over });
/** What the app remembers of one that was typed and not confirmed. */
const typedOf = (x) => ({ text: x.text, n: x.shown.n, before: x.before });
const you = (n, text) => ({ n, kind: 'you', text });
/** A thread that logs what's typed, unless told otherwise. */
function rig(over = {}) {
  const log = { phases: [], sends: [], claims: new Set() };
  const thread = { session: 's1', entries: [you(1, 'hello'), { n: 2, kind: 'claude', text: 'Which?' }], prompt: ['> '], status: { status: 'finished', at: 500 }, takes: true };
  let t = 1000;
  const io = {
    asks: async () => ({ state: 'asks', shown: shown() }),
    cant: () => null,
    send: async (agent, text) => {
      log.sends.push([agent, text]);
      if (thread.takes) thread.entries = [...thread.entries, you(thread.entries.at(-1).n + 1, text)];
    },
    look: async (_, text) => traceOf(text, thread.entries && thread, thread.prompt, thread.status),
    claim: (a) => !log.claims.has(a) && !!log.claims.add(a),
    release: (a) => void log.claims.delete(a),
    now: () => t,
    wait: async (ms) => void (t += ms),
    put: (x) => log.phases.push(x.phase),
    ...over,
  };
  return { io, log, thread };
}

test('it goes once, to its own thread, and is sent once the log has it', async () => {
  const { io, log } = rig();
  assert.equal((await handOff(h(), io)).phase, 'sent');
  assert.deepEqual(log.sends, [['a', TEXT]]);
  assert.deepEqual(log.phases, ['checking', 'sending', 'confirming', 'sent']);
  assert.equal(log.claims.size, 0);
});

test('with its log unreadable after typing, a turn that starts then confirms it; one from before, or words still at the prompt, do not', async () => {
  const run = async (at, prompt) => {
    const r = rig();
    r.io.send = async () => Object.assign(r.thread, { entries: null, prompt, status: { status: 'running', at } });
    return (await handOff(h(), r.io)).phase;
  };
  assert.deepEqual([await run(1000, ['> ']), await run(900, ['> ']), await run(1000, ['> ' + TEXT]), await run(1000, null)], ['sent', 'unknown', 'unknown', 'unknown']);
});

test('a turn about something else is no proof when the log can be read', async () => {
  const r = rig();
  Object.assign(r.thread, { takes: false, status: { status: 'running', at: 6000 } });
  const got = await handOff(h(), r.io);
  assert.equal(got.phase, 'unknown');
  assert.equal((await lookAgain(got, r.io)).phase, 'unknown');
});

test('the same answer said earlier is no proof of this one, and hides neither it nor one stuck at the prompt', async () => {
  const r = rig();
  Object.assign(r.thread, { takes: false, entries: [you(1, '1 B'), { n: 2, kind: 'claude', text: 'And now?' }] });
  const type = r.io.send;
  // Enter is swallowed: the words stay at the prompt.
  r.io.send = async (a, text) => (await type(a, text), (r.thread.prompt = ['> ' + text]));
  const got = await handOff(h({ text: '1 B' }), r.io);
  assert.deepEqual([got.phase, got.why], ['unknown', AT_PROMPT]);
  // Once you say to answer again, nothing is typed on top: not the same, not
  // another pick, not with a comment, not for a later question.
  const prior = typedOf(got);
  assert.equal(stillThere(prior, await r.io.look('a', prior.text)), true);
  for (const over of [{ text: '1 B' }, { text: '1 A' }, { text: '1 B. smaller' }, { text: '2 A', shown: shown({ n: 9 }) }]) {
    r.io.asks = async () => ({ state: 'asks', shown: over.shown ?? shown() });
    const again = await handOff(h({ ...over, prior }), r.io);
    assert.deepEqual([again.phase, again.why], ['failed', STUCK]);
  }
  assert.equal(r.log.sends.length, 1);
  // Cleared there, it can go.
  r.io.asks = async () => ({ state: 'asks', shown: shown() });
  Object.assign(r.thread, { prompt: ['> '], takes: true });
  r.io.send = type;
  assert.equal((await handOff(h({ text: '1 A', prior }), r.io)).phase, 'sent');
  // The log keeps its newest entries: the old one drops off as this one lands.
  r.thread.entries = [{ n: 2, kind: 'claude', text: 'And now?' }, you(3, '1 B')];
  assert.equal((await lookAgain(got, r.io)).phase, 'sent');
});

test('another log than the one it was typed into proves nothing: it may be a copy', async () => {
  const r = rig();
  r.io.send = async () => Object.assign(r.thread, { session: 's2', entries: [you(8, TEXT)] });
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
  const blind = rig();
  blind.thread.entries = null;
  assert.deepEqual([(await handOff(h(), blind.io)).phase, blind.log.sends.length], ['failed', 0]);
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

test('a thread that cannot take it now gets nothing, and it is not left to go later', async () => {
  const { io } = rig({ send: async () => { throw new NotNow('The thread is stopped at its usage limit'); } });
  const got = await handOff(h(), io);
  assert.deepEqual([got.phase, got.why, io.now()], ['failed', 'The thread is stopped at its usage limit', 1000]);
});

test('once typing began, no sign of it is never called not sent, however often it is looked for', async () => {
  const broke = rig({ send: async () => { throw new Error('link dropped'); } });
  const one = await handOff(h(), broke.io);
  assert.deepEqual([one.phase, one.why], ['unknown', 'link dropped']);
  for (const change of [{}, { prompt: null }, { prompt: [] }, { status: null }, { status: { status: 'running', at: 9000 } }, { entries: null }]) {
    const r = rig();
    r.thread.takes = false;
    let got = await handOff(h(), r.io);
    Object.assign(r.thread, change);
    for (let i = 0; i < 3; i++) got = await lookAgain(got, r.io);
    assert.deepEqual([got.phase, got.checked, r.log.sends.length], ['unknown', true, 1]);
  }
  assert.equal((await lookAgain(one, { ...broke.io, look: async () => { throw new Error(); } })).phase, 'unknown');
});

test('answering again looks for the first try before typing it twice', async () => {
  const r = rig();
  r.thread.takes = false;
  const got = await handOff(h(), r.io);
  r.thread.entries = [...r.thread.entries, you(3, TEXT)];
  const prior = typedOf(got);
  assert.equal((await handOff(h({ prior }), r.io)).phase, 'sent');
  // Changed since, it's no answer to a question that has one.
  assert.equal((await handOff(h({ text: '1 A', prior }), r.io)).phase, 'elsewhere');
  assert.equal(r.log.sends.length, 1);
});

test('after a restart, one that was going may have gone', () => {
  assert.deepEqual(['checking', 'sending', 'confirming', 'sent', 'failed'].map((phase) => afterRestart(h({ phase })).phase), ['failed', 'unknown', 'unknown', 'sent', 'failed']);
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
