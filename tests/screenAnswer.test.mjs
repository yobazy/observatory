// Answering a permission prompt from the app (screen.ts): the key goes only to
// the question you saw, and to nothing when that can't be told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const all = readFileSync(new URL('./fixtures/claude-prompts-fullscreen-114x37.bin', import.meta.url));
const size = { cols: 114, rows: 37 };
// `run`: what the CLI has printed since it started. `history`: how nebula
// answers when asked for all of it.
const w = (globalThis.__screen = { run: all, sent: [], history: null, taps: [] });
const whole = async () => ({ end_seq: w.run.length, ...size, data: w.run });
w.tail = async (max) => ({ end_seq: w.run.length, ...size, data: w.run.subarray(-max) });
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(`const w = globalThis.__screen; ${code}`)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@tauri-apps/api/core') return js('export const invoke = () => w.history();');
    if (spec === '@xterm/xterm' && ctx.parentURL?.endsWith('/screen.ts')) {
      return js(`import x from ${JSON.stringify(import.meta.resolve('@xterm/xterm'))}; export const Terminal = x.Terminal;`);
    }
    if (spec === './client') {
      return js(`export const decode = (d) => d, promptAnswered = () => {}, tailOutput = (s, max) => w.tail(max);
        import { noteKeys } from ${JSON.stringify(new URL('../src/nebula/typed.ts', import.meta.url).href)};
        export const sendInput = async (s, keys) => (noteKeys(s.Agent, keys), void w.sent.push(keys));`);
    }
    return next(/^\.\/[^.]+$/.test(spec) ? `${spec}.ts` : spec, ctx);
  },
});
const { unsentLine } = await import('../src/nebula/typed.ts');
const { answer, findQuestion, readScreen } = await import('../src/nebula/screen.ts');

const A = { id: 'A', name: 'Plan', alive: true };
const ticks = (head, end) => {
  const tick = Buffer.from('\x1b[22;107H1\x1b[34;2H');
  return Buffer.concat([head, Buffer.alloc(end - head.length, tick)]);
};
const seen = async (run) => {
  w.run = run;
  w.history = whole;
  w.sent.length = 0;
  const q = findQuestion(await readScreen(A));
  assert.equal(q.choices[0].label, 'Yes');
  return q;
};

test('the question on screen gets its key', async () => {
  const q = await seen(ticks(all, 150_000));
  await answer(A, q, q.choices[0]);
  assert.deepEqual(w.sent, ['1']);
});

test('that key is not taken for words left on the prompt line, which the reply box would pick up', async () => {
  const q = await seen(ticks(all, 150_000));
  await answer(A, q, q.choices[0]);
  assert.equal(unsentLine('A'), '');
});

test('a restarted thread gets no key for what its old run asked', async () => {
  // The same ticks in both, so the ends of their output are the same bytes.
  for (const end of [110_000, 150_000, 190_000]) {
    const q = await seen(ticks(all, 150_000));
    w.run = ticks(Buffer.from('\x1b[2J\x1b[1;1HWorking on it'), end);
    await assert.rejects(answer(A, q, q.choices[0]), /isn't asking that any more/, `at ${end}`);
    assert.deepEqual(w.sent, []);
    await readScreen({ ...A, alive: false });
  }
});

test("no key when its screen can't be read for sure", async () => {
  for (const history of [async () => null, async () => Promise.reject(new Error('no answer'))]) {
    const q = await seen(ticks(all, 60_000));
    w.history = history;
    await assert.rejects(answer(A, q, q.choices[0]), /nothing was pressed/);
    assert.deepEqual(w.sent, []);
  }
});

test("a thread that isn't alive has nothing to read, and nothing kept", async () => {
  await seen(ticks(all, 60_000));
  assert.equal(await readScreen({ ...A, alive: false }), null);
  let asked = 0;
  w.history = () => (asked++, whole());
  await readScreen(A);
  assert.equal(asked, 1);
});
