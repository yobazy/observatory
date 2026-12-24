import test from 'node:test';
import assert from 'node:assert/strict';
import { movedTo, moveAssistant, stillOn, strays, tellOff, unfinished } from '../src/nebula/assistantMove.ts';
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
    assert.deepEqual(await moveAssistant(from, to, w.deps), { ok: true, left: [], lost: null });
    assert.equal(w.most(), 1);
    const now = Object.keys(w.kept).filter((k) => w.kept[k]);
    assert.deepEqual(now, to === 'off' ? [] : [to === 'here' ? 'here' : to.machine]);
  }
});

test("a new home that can't be told leaves it on the old one, and one that lost its answer may run too", async () => {
  const off = world('pc', { down: ['mini'] });
  assert.deepEqual(await moveAssistant(pc, mini, off.deps), { ok: false, left: ['mini'], lost: null });
  assert.deepEqual([off.kept.pc, off.kept.mini], [true, false]);
  const lost = world('pc', { loses: ['mini'] });
  assert.deepEqual(await moveAssistant(pc, mini, lost.deps), { ok: false, left: ['mini'], lost: null });
  assert.equal(lost.kept.pc, true);
});

test("moved off a machine that's away, that one is remembered; this Mac's prefs failing changes nothing elsewhere", async () => {
  assert.deepEqual(await moveAssistant(pc, mini, world('pc', { down: ['pc'] }).deps), { ok: true, left: ['pc'], lost: null });
  const w = world('here', { refuses: true });
  assert.equal((await moveAssistant('here', pc, w.deps)).ok, false);
  assert.deepEqual(w.kept, { pc: false, mini: false, here: true });
});

test('moved or turned off from the phone, this Mac follows what the machines say', () => {
  const s = (on, home = null) => ({ on, kept: on, agentId: null, why: null, home });
  assert.deepEqual(movedTo(pc, { pc: s(false, 'mini'), mini: s(true, 'mini') }), mini);
  assert.equal(movedTo(pc, { pc: s(false), mini: s(false) }), 'off');
  assert.equal(movedTo(pc, { pc: s(true), mini: s(true) }), null);
  // Its home hasn't answered, or names one that hasn't.
  assert.equal(movedTo(pc, { mini: s(true) }), null);
  assert.equal(movedTo(pc, { pc: s(false, 'mini') }), null);
  assert.deepEqual(stillOn(['mini'], 'pc', { pc: s(true), mini: s(true) }), ['mini']);
  assert.deepEqual(stillOn(['mini'], 'pc', { pc: s(false), mini: s(true) }), []);
});

test("a thread that's listed but not running isn't called ready", () => {
  const line = (thread, why = null) => assistantLine({ thread, away: null, status: { on: true, kept: true, agentId: 'a', why, home: 'pc' } }).text;
  assert.equal(line('finished'), 'Ready');
  assert.equal(line('terminated', 'It ended 3 times in 10 minutes'), 'It ended 3 times in 10 minutes');
  assert.equal(line('terminated'), 'Stopped');
});

test('turned on or moved from the phone while this Mac had it off or on itself, this Mac follows', () => {
  const s = (on, home = null) => ({ on, kept: on, agentId: null, why: null, home });
  assert.deepEqual(movedTo('off', { pc: s(true, 'pc') }), pc);
  assert.deepEqual(movedTo('here', { pc: s(true, 'pc') }), pc);
  // On only by a Linux serve's default: this Mac keeps its own.
  assert.equal(movedTo('here', { pc: s(true) }), null);
  // Turned off here while pc was away: it's told, not followed.
  assert.equal(movedTo('off', { pc: s(true, 'pc') }, ['pc']), null);
  assert.equal(movedTo('off', { pc: s(true), mini: s(true) }), null);
});

test("a move that fails after the old home was told says so when that one can't be put back", async () => {
  const w = world('pc');
  let up = true;
  const tell = w.deps.tell;
  const deps = { ...w.deps, up: (m) => m !== 'pc' || up, tell: async (m, keeps) => {
    if (m === 'mini') {
      up = false;
      throw new Error('refused');
    }
    return tell(m, keeps);
  } };
  assert.equal((await moveAssistant(pc, mini, deps)).lost, 'pc');
});

test("an old home that's there but won't stop keeps it: the new one never starts beside it", async () => {
  for (const to of [mini, 'here', 'off']) {
    const w = world('pc');
    const tell = w.deps.tell;
    const deps = { ...w.deps, tell: (m, keeps) => (m === 'pc' && !keeps ? Promise.reject(new Error('disk full')) : tell(m, keeps)) };
    assert.deepEqual(await moveAssistant(pc, to, deps), { ok: false, left: [], lost: null });
    assert.deepEqual([w.most(), w.kept], [1, { pc: true, mini: false, here: false }]);
  }
});

test('a move the app quit during is finished only once nothing runs it', () => {
  const s = (on) => ({ on, kept: on, agentId: null, why: null, home: null });
  assert.equal(unfinished({ from: pc, to: mini }, { pc: s(false), mini: s(false) }), true);
  assert.equal(unfinished({ from: pc, to: mini }, { pc: s(true), mini: s(false) }), false);
  assert.equal(unfinished({ from: pc, to: mini }, { mini: s(false) }), false);
  assert.equal(unfinished({ from: pc, to: 'here' }, { pc: s(false) }), true);
  assert.equal(unfinished({ from: pc, to: 'off' }, { pc: s(false) }), false);
});

test('the old home is told to go on even when this machine cannot save that', async () => {
  const w = world('pc');
  const deps = { ...w.deps, save: async () => { throw new Error('disk full'); } };
  assert.equal((await moveAssistant(pc, 'here', deps)).ok, false);
  assert.equal(w.kept.pc, true);
});

test('one running only because nobody told it otherwise is told, and a phone\'s choice is not', () => {
  const s = (on, home) => ({ on, kept: on, agentId: null, why: null, home });
  assert.deepEqual(strays('pc', { pc: s(true, 'pc'), mini: s(true, null) }), ['mini']);
  assert.deepEqual(strays('pc', { pc: s(true, 'pc'), mini: s(true, 'mini') }), []);
  assert.deepEqual(strays('pc', { pc: s(false, 'pc'), mini: s(true, null) }), []);
  assert.deepEqual(strays(null, { mini: s(true, null) }), []);
});

test('a move that begins while machines are being told is not undone by the rest of what was read before it', async () => {
  const told = [];
  let moved = false;
  const tell = async (m) => {
    told.push(m);
    if (m === 'pc') moved = true;
  };
  assert.equal(await tellOff(['pc', 'mini'], tell, () => !moved), false);
  assert.deepEqual(told, ['pc']);
  // One that can't be told doesn't keep the others from hearing.
  const heard = [];
  assert.equal(await tellOff(['pc', 'mini'], async (m) => {
    if (m === 'pc') throw new Error('gone');
    heard.push(m);
  }, () => true), true);
  assert.deepEqual(heard, ['mini']);
});
