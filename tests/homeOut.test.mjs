import test from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_MS, HomeOut, readKept } from '../src/nebula/homeOut.ts';

/** A clock moved by hand, and starts that end when told to. */
function setup() {
  const timers = new Set();
  const started = [];
  const kept = [];
  const opened = [];
  const out = new HomeOut({
    start: (o) => new Promise((ok, no) => started.push({ text: o.text, ok, no })),
    opened: (o, thread) => opened.push(thread),
    keep: (texts) => kept.push(texts),
    after: (ms, f) => {
      const t = { ms, f };
      timers.add(t);
      return () => timers.delete(t);
    },
  });
  const pass = (ms) => [...timers].filter((t) => t.ms <= ms).forEach((t) => (timers.delete(t), t.f()));
  const settle = () => new Promise((r) => setImmediate(r));
  return { out, started, kept, opened, pass, settle, timers };
}
const task = (text, open = false) => ({ text, where: 'storefront', how: {}, open });

test('a task waits for Undo, then starts once', async () => {
  const { out, started, pass, settle } = setup();
  const id = out.send(task('fix the cart'));
  assert.equal(out.current[0].state, 'held');
  assert.equal(started.length, 0);
  pass(HOLD_MS);
  void out.go(id);
  assert.equal(started.length, 1);
  started[0].ok({ thread: 't1', note: 'Started.' });
  await settle();
  assert.deepEqual([out.current[0].state, out.current[0].thread], ['started', 't1']);
});

test('Undo starts nothing and gives the words back', () => {
  const { out, started, pass, kept, timers } = setup();
  const id = out.send(task('fix the cart'));
  assert.equal(out.takeBack(id), 'fix the cart');
  assert.equal(timers.size, 0);
  pass(HOLD_MS);
  assert.equal(started.length, 0);
  assert.deepEqual(out.current, []);
  assert.deepEqual(kept.at(-1), []);
});

test('one kept from before a close counts down again; one that failed starts again when asked', async () => {
  const { out, started, pass, settle } = setup();
  out.restore([{ text: 'a', where: 'x', how: {}, state: 'held' }, { text: 'b', where: 'y', how: {}, state: 'failed', note: 'no' }]);
  assert.deepEqual(out.current.map((o) => [o.text, o.state]), [['a', 'held'], ['b', 'failed']]);
  pass(HOLD_MS);
  void out.again(out.current[1].id);
  void out.again(out.current[1].id);
  assert.deepEqual(started.map((s) => s.text), ['a', 'b']);
  started[1].no(new Error('still no'));
  await settle();
  assert.deepEqual([out.current[1].state, out.current[1].note], ['failed', 'still no']);
});

test('one that waits for its machine can be taken back, and its failure says nothing', async () => {
  const { out, started, pass, settle } = setup();
  const id = out.send(task('fix the cart'));
  pass(HOLD_MS);
  out.change(id, { waits: true });
  assert.equal(out.takeBack(id), 'fix the cart');
  started[0].no(new Error('taken back'));
  await settle();
  assert.deepEqual(out.current, []);
});

test('Undo is too late once it is starting', () => {
  const { out, pass } = setup();
  const id = out.send(task('fix the cart'));
  pass(HOLD_MS);
  assert.equal(out.takeBack(id), null);
  out.dismiss(id);
  assert.equal(out.current.length, 1);
});

test('putting the phone away starts what is held, once', () => {
  const { out, started, pass } = setup();
  out.send(task('one'));
  out.send(task('two'));
  out.hurry();
  pass(HOLD_MS);
  assert.deepEqual(started.map((s) => s.text).sort(), ['one', 'two']);
});

test('asked to open, it starts at once and opens', async () => {
  const { out, started, opened, settle } = setup();
  out.send(task('fix the cart', true));
  started[0].ok({ thread: 't1', note: '' });
  await settle();
  assert.deepEqual(opened, ['t1']);
});

test('one that fails says why and still has its words', async () => {
  const { out, started, pass, kept, settle } = setup();
  const id = out.send(task('fix the cart'));
  pass(HOLD_MS);
  assert.deepEqual(kept.at(-1), ['fix the cart'], 'kept until it has started');
  started[0].no(new Error("pc can't be reached."));
  await settle();
  assert.deepEqual([out.current[0].state, out.current[0].note], ['failed', "pc can't be reached."]);
  assert.deepEqual(kept.at(-1), ['fix the cart']);
  assert.equal(out.takeBack(id), 'fix the cart');
});

test('what had not started comes back to the box with the draft', () => {
  assert.equal(readKept(JSON.stringify({ draft: 'half a tho', waiting: ['fix the cart'] })), 'fix the cart\n\nhalf a tho');
  for (const bad of [null, '', '{', 'null', '[]', '{"draft":4,"waiting":[1,""]}']) assert.equal(readKept(bad), '');
});
