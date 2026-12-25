// A full-screen CLI's permission prompt, read once its question was drawn
// longer ago than the end of the output reaches (screenKept.ts). The fixture is
// Claude Code 2.1.358 with 30 of its subagents' prompts answered in a row, and
// what it had printed as each came up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import xterm from '@xterm/xterm';
import { findQuestion } from '../src/nebula/question.ts';
import { replayScreen } from '../src/nebula/replay.ts';
import { createKept, drawsInPlace } from '../src/nebula/screenKept.ts';
import { asksWhileWorking, checkWait } from '../src/nebula/waitCheck.ts';

const file = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const all = file('claude-prompts-fullscreen-114x37.bin');
const ups = JSON.parse(file('claude-prompts-fullscreen-114x37.json'));
const size = { cols: 114, rows: 37 };
const MAX = 16_000;
const make = (o) => new xterm.Terminal(o);
const tailAt = (end, max = MAX) => ({ end_seq: end, ...size, data: all.subarray(Math.max(0, end - max), end) });

function keeper(from = () => all.length) {
  const asked = [];
  const kept = createKept(make, async (id) => {
    asked.push(id);
    const end = from();
    return end && { end_seq: end, ...size, data: all.subarray(0, end) };
  });
  return { ...kept, asked };
}

test('the end of its output alone loses the prompt', async () => {
  const lines = await replayScreen(make, tailAt(all.length).data, size);
  assert.equal(asksWhileWorking(lines), false);
  assert.equal(checkWait({ since: 0, screen: lines }), 'working');
});

test('from all of it, the prompt is there to answer', async () => {
  const lines = await keeper().read('A', tailAt(all.length), MAX);
  assert.equal(asksWhileWorking(lines), true);
  assert.equal(checkWait({ since: 0, screen: lines }), 'waiting');
  const q = findQuestion(lines);
  assert.deepEqual(q.choices.map((c) => c.label), ['Yes', 'No']);
  assert.ok(q.detail.some((l) => l.includes('part 5')), q.detail.join('\n'));
});

test('each prompt reads as it comes up, with all of it asked for once', async () => {
  let end = ups[0];
  const k = keeper(() => end);
  for (end of ups) {
    const lines = await k.read('A', tailAt(end), MAX);
    assert.equal(asksWhileWorking(lines), true, `at ${end}`);
    assert.deepEqual(lines, await replayScreen(make, all.subarray(0, end), size), `at ${end}`);
  }
  assert.deepEqual(k.asked, ['A']);
});

test('reads at once take turns, and a late one changes nothing', async () => {
  const k = keeper(() => ups[20]);
  const [a, b, late] = await Promise.all([20, 22, 21].map((n) => k.read('A', tailAt(ups[n]), MAX)));
  assert.notDeepEqual(a, b);
  assert.deepEqual(late, b);
  assert.equal(k.asked.length, 1);
});

test('output missed between two reads, or a new run of the CLI, starts it over', async () => {
  let end = ups[0];
  const k = keeper(() => end);
  await k.read('A', tailAt(end), MAX);
  await k.read('A', tailAt((end = all.length)), MAX);
  assert.equal(k.asked.length, 2);
  k.drop('A');
  await k.read('A', tailAt(end), MAX);
  assert.equal(k.asked.length, 3);
  await k.read('A', tailAt(end), MAX, false, true);
  assert.equal(k.asked.length, 4, 'a fresh read goes by nothing kept');
  assert.equal(await k.read('A', tailAt(end, 1000), MAX), null, 'all of a short output is read as it is');
});

test('a CLI that scrolls, a server that gives no size and a sleeping thread are read as before', async () => {
  const inline = file('claude-tall-inline-120x40.bin');
  assert.equal(drawsInPlace(inline), false);
  assert.equal(drawsInPlace(all), true);
  const k = keeper(() => 0);
  assert.equal(await k.read('A', { end_seq: inline.length, ...size, data: inline }, 10), null);
  assert.equal(await k.read('A', { end_seq: all.length, data: tailAt(all.length).data }, MAX), null);
  assert.deepEqual(k.asked, []);
  await assert.rejects(k.read('A', tailAt(all.length), MAX), /no live terminal/);
});

// A restarted CLI counts from 0 again, and nobody hears the old one end when
// its terminal isn't open.
const spin = (n) => `\x1b[22;107H${n % 10}\x1b[34;2H`;
const upTo = (head, end, tick = spin) => {
  const parts = [head];
  for (let len = head.length, n = 0; len < end; n++) len += parts[parts.push(Buffer.from(tick(n))) - 1].length;
  return Buffer.concat(parts).subarray(0, end);
};
const FULL = 48_000;
const first = upTo(all, 150_001);
/** A run that asks nothing. */
const quiet = (end) => upTo(Buffer.from('\x1b[2J\x1b[1;1HWorking on it'), end, (n) => `\x1b[5;3HStep ${n}\x1b[34;2H`);
const of = (run) => ({ end_seq: run.length, ...size, data: run.subarray(-FULL) });

for (const end of [90_001, 110_001, 149_001, 150_001, 151_001, 190_001, 197_501, 210_001]) {
  test(`a new run that ends at ${end}, after one at ${first.length}, is read as itself`, async () => {
    let run = first;
    let asked = 0;
    const k = createKept(make, async () => (asked++, { end_seq: run.length, ...size, data: run }));
    assert.equal(asksWhileWorking(await k.read('A', of(run), FULL)), true);
    run = quiet(end);
    const lines = await k.read('A', of(run), FULL);
    assert.equal(findQuestion(lines), null);
    assert.deepEqual(lines, await replayScreen(make, run, size));
    assert.equal(asked, 2);
  });
}

test("a CLI that ends while its screen is drawn isn't kept", async () => {
  let end = ups[0];
  let ends = false;
  let asked = 0;
  const dies = (o) => {
    const term = make(o);
    const write = term.write.bind(term);
    term.write = (data, done) => {
      if (ends) k.drop('A');
      write(data, done);
    };
    return term;
  };
  const k = createKept(dies, async () => (asked++, { end_seq: end, ...size, data: all.subarray(0, end) }));
  await k.read('A', tailAt(end), MAX);
  ends = true;
  end = ups[1];
  await assert.rejects(k.read('A', tailAt(end), MAX), /terminal ended/);
  ends = false;
  assert.equal(asksWhileWorking(await k.read('A', tailAt(end), MAX)), true);
  assert.equal(asked, 2);
});
