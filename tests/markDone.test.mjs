import test from 'node:test';
import assert from 'node:assert/strict';
import { markDone, UNDO_MS } from '../src/nebula/markDone.ts';

/** A world with threads, an open one, and a record of what was asked of it. */
function world({ threads, open = null, fail = {} }) {
  const calls = [];
  const notices = [];
  const state = { threads: structuredClone(threads), open };
  const deps = {
    now: (id) => {
      const t = state.threads[id];
      return t ? { agent: t.agent, extras: t.extras } : null;
    },
    request: async (variant, { id }) => {
      calls.push(`${variant} ${id}`);
      if (fail[variant]) throw new Error(fail[variant]);
      state.threads[id].agent.archived = variant === 'ArchiveAgent';
    },
    flash: (text, ms, action = null) => notices.push({ text, ms, action }),
    openId: () => state.open,
    moveOn: () => (state.open = 'next'),
    open: (id) => (state.open = id),
  };
  return { deps, calls, notices, state };
}

const idle = (name) => ({ agent: { id: name, name, status: 'finished', unseen: false, archived: false }, extras: { asks: false } });

test('Done archives an idle thread and offers Undo, which unarchives it', async () => {
  const w = world({ threads: { a1: idle('a1') } });
  assert.equal(await markDone('a1', w.deps), true);
  assert.deepEqual(w.calls, ['ArchiveAgent a1']);
  assert.equal(w.state.threads.a1.agent.archived, true);
  const last = w.notices.at(-1);
  assert.equal(last.text, 'Marked a1 done');
  assert.equal(last.ms, UNDO_MS);
  assert.equal(last.action.label, 'Undo');
  last.action.run();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.calls, ['ArchiveAgent a1', 'UnarchiveAgent a1']);
  assert.equal(w.state.threads.a1.agent.archived, false);
  assert.equal(w.notices.at(-1).text, 'a1 is back');
});

test('Done on the open thread moves on, and Undo opens it again unless you opened another since', async () => {
  const w = world({ threads: { a1: idle('a1') }, open: 'a1' });
  await markDone('a1', w.deps);
  assert.equal(w.state.open, 'next');
  w.notices.at(-1).action.run();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.state.open, 'a1');

  const v = world({ threads: { a1: idle('a1') }, open: 'a1' });
  await markDone('a1', v.deps);
  v.state.open = 'elsewhere';
  v.notices.at(-1).action.run();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(v.state.threads.a1.agent.archived, false);
  assert.equal(v.state.open, 'elsewhere');
});

test('a thread that started working or asked something since the check appeared is left alone', async () => {
  const running = idle('a1');
  running.agent.status = 'running';
  const asking = idle('a2');
  asking.extras = { asks: true };
  const w = world({ threads: { a1: running, a2: asking }, open: 'a1' });
  assert.equal(await markDone('a1', w.deps), false);
  assert.equal(await markDone('a2', w.deps), false);
  assert.equal(await markDone('gone', w.deps), false);
  assert.deepEqual(w.calls, []);
  assert.equal(w.state.open, 'a1');
  assert.equal(w.notices[0].text, "a1 isn't at rest any more, so it stays open");
  assert.equal(w.notices[0].action, null);
});

test('an archive that fails says so, offers no Undo and keeps the thread open', async () => {
  const w = world({ threads: { a1: idle('a1') }, open: 'a1', fail: { ArchiveAgent: 'daemon gone' } });
  assert.equal(await markDone('a1', w.deps), false);
  assert.equal(w.state.open, 'a1');
  assert.deepEqual(w.notices, [{ text: "Couldn't archive a1: daemon gone", ms: undefined, action: null }]);
});

test('an Undo that fails says so and leaves the selection alone', async () => {
  const w = world({ threads: { a1: idle('a1') }, open: 'a1', fail: { UnarchiveAgent: 'daemon gone' } });
  await markDone('a1', w.deps);
  w.notices.at(-1).action.run();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.state.open, 'next');
  assert.equal(w.notices.at(-1).text, "Couldn't bring back a1: daemon gone");
});

test('Done on a piece of work takes its review along, and brings both back', async () => {
  const w = world({ threads: { a1: idle('a1'), r1: idle('r1') }, open: 'r1' });
  assert.equal(await markDone('a1', w.deps, ['r1']), true);
  assert.deepEqual(w.calls, ['ArchiveAgent a1', 'ArchiveAgent r1']);
  assert.equal(w.state.open, 'next');
  w.notices.at(-1).action.run();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.calls.slice(2), ['UnarchiveAgent a1', 'UnarchiveAgent r1']);
  assert.equal(w.state.open, 'r1');
});

test('with its review at work again, nothing is archived', async () => {
  const w = world({ threads: { a1: idle('a1'), r1: { ...idle('r1'), agent: { ...idle('r1').agent, status: 'needs_feedback' } } } });
  assert.equal(await markDone('a1', w.deps, ['r1']), false);
  assert.deepEqual(w.calls, []);
});
