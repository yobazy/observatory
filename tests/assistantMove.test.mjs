import test from 'node:test';
import assert from 'node:assert/strict';
import { movedTo, moveAssistant, stillOn } from '../src/nebula/assistantMove.ts';
import { assistantLine } from '../src/nebula/assistantStatus.ts';

const pc = { machine: 'pc' };
const mini = { machine: 'mini' };
/** Two machines and this one, each with whether it keeps the assistant, and what was written in order. */
function world(on, { down = [], loses = [], refuses = false } = {}) {
  const kept = { pc: false, mini: false, here: false, [on]: true };
  const order = [];
  let most = 1;
  const count = () => (most = Math.max(most, Object.values(kept).filter(Boolean).length));
  return {
    kept,
    order,
    most: () => most,
    deps: {
      machines: ['pc', 'mini'],
      up: (m) => !down.includes(m),
      tell: async (m, keeps) => {
        kept[m] = keeps;
        order.push(`${m} ${keeps}`);
        count();
        if (loses.includes(m)) throw new Error('the connection dropped');
      },
      save: async (home) => {
        if (refuses) throw new Error('disk full');
        kept.here = home === 'here';
        order.push(`here ${kept.here}`);
        count();
      },
    },
  };
}

test('a move tells the old home before the new one, so two never run at once', async () => {
  for (const [from, to, name] of [[pc, mini, 'pc'], ['here', pc, 'here'], [pc, 'here', 'pc'], [pc, 'off', 'pc']]) {
    const w = world(name);
    assert.deepEqual(await moveAssistant(from, to, w.deps), { ok: true, left: [] });
    assert.equal(w.most(), 1);
    const now = Object.keys(w.kept).filter((k) => w.kept[k]);
    assert.deepEqual(now, to === 'off' ? [] : [to === 'here' ? 'here' : to.machine]);
  }
});

test("a new home that can't be told leaves it on the old one, and one that lost its answer may run too", async () => {
  const off = world('pc', { down: ['mini'] });
  assert.deepEqual(await moveAssistant(pc, mini, off.deps), { ok: false, left: ['mini'] });
  assert.deepEqual([off.kept.pc, off.kept.mini], [true, false]);
  const lost = world('pc', { loses: ['mini'] });
  assert.deepEqual(await moveAssistant(pc, mini, lost.deps), { ok: false, left: ['mini'] });
  assert.equal(lost.kept.pc, true);
});

test("moved off a machine that's away, that one is remembered; this Mac's prefs failing changes nothing elsewhere", async () => {
  assert.deepEqual(await moveAssistant(pc, mini, world('pc', { down: ['pc'] }).deps), { ok: true, left: ['pc'] });
  const w = world('here', { refuses: true });
  assert.equal((await moveAssistant('here', pc, w.deps)).ok, false);
  assert.deepEqual(w.kept, { pc: false, mini: false, here: true });
});

test('moved or turned off from the phone, this Mac follows what the machines say', () => {
  const s = (on, home = null) => ({ on, kept: on, agentId: null, why: null, home });
  assert.deepEqual(movedTo('pc', { pc: s(false, 'mini'), mini: s(true, 'mini') }), mini);
  assert.equal(movedTo('pc', { pc: s(false), mini: s(false) }), 'off');
  assert.equal(movedTo('pc', { pc: s(true), mini: s(true) }), null);
  // Its home hasn't answered, or names one that hasn't.
  assert.equal(movedTo('pc', { mini: s(true) }), null);
  assert.equal(movedTo('pc', { pc: s(false, 'mini') }), null);
  assert.deepEqual(stillOn(['mini'], 'pc', { pc: s(true), mini: s(true) }), ['mini']);
  assert.deepEqual(stillOn(['mini'], 'pc', { pc: s(false), mini: s(true) }), []);
});

test("a thread that's listed but not running isn't called ready", () => {
  const line = (thread, why = null) => assistantLine({ thread, away: null, status: { on: true, kept: true, agentId: 'a', why, home: 'pc' } }).text;
  assert.equal(line('finished'), 'Ready');
  assert.equal(line('terminated', 'It ended 3 times in 10 minutes'), 'It ended 3 times in 10 minutes');
  assert.equal(line('disconnected'), 'Stopped');
});
