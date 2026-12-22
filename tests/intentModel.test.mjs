import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIntent, PAGES } from '../src/nebula/intent.ts';
import {
  askModel,
  modelAsker,
  modelSettings,
  requestBody,
  warmUp,
  MODEL_DEFAULT,
} from '../src/nebula/intentModel.ts';
import { SETTINGS_TABS } from '../src/nebula/settingsRows.ts';

const thread = (id, name, project, projectName, o = {}) => ({
  id,
  name,
  project,
  projectName,
  branch: 'main',
  machine: null,
  busy: false,
  needsYou: false,
  recentAt: 0,
  ...o,
});

const world = {
  projects: [
    { id: 'p-garden', name: 'garden', machine: null },
    { id: 'p-blog', name: 'blog', machine: null },
  ],
  threads: [
    thread('t-redesign', 'Blog redesign', 'p-blog', 'blog', { recentAt: 2 }),
    thread('t-docs', 'Old docs', 'p-garden', 'garden', { recentAt: 1 }),
  ],
  pages: PAGES,
  settingsTabs: SETTINGS_TABS,
  settings: [],
  openThread: 't-docs',
};

const on = { ...MODEL_DEFAULT, on: true, endpoint: 'http://127.0.0.1:7777' };
const flush = () => new Promise((r) => setImmediate(r));

/** Timers on a clock that moves only when told. */
function clock() {
  let t = 0;
  const timers = [];
  return {
    now: () => t,
    after(ms, fn) {
      const x = { at: t + ms, fn, live: true };
      timers.push(x);
      return () => void (x.live = false);
    },
    async tick(ms) {
      const end = t + ms;
      for (;;) {
        const next = timers.filter((x) => x.live && x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        t = next.at;
        next.live = false;
        next.fn();
        await flush();
      }
      t = end;
      await flush();
    },
  };
}

/** A fetch whose answers the test hands out, one per call, when it likes. */
function fakeFetch() {
  const calls = [];
  const fetch = (url, init) =>
    new Promise((resolve, reject) => {
      calls.push({ url, init, body: JSON.parse(init.body), resolve, reject });
    });
  return { fetch, calls };
}

const reply = (name, args) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }] }) });
const noCall = { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'I am not sure.' } }] }) };

/** ⌘K's side: each text typed, and the model row it shows now. */
function palette(c, f, settings = on) {
  const shown = [];
  const asker = modelAsker({ fetch: f.fetch, after: c.after, now: c.now }, (text, row) => shown.push({ text, row }));
  let box = '';
  return {
    type(text) {
      box = text;
      asker.typed(text, parseIntent(text, world), world, settings);
    },
    /** The row shown for the text in the box now. */
    row: () => [...shown].reverse().find((s) => s.text === box)?.row ?? null,
    shown,
  };
}

const DECIDE = 'can you bring up the stuff I have to decide';

test('a tool call navigate{target: "decisions"} gives the Do row for Decisions, marked as guessed', async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type(DECIDE);
  assert.equal(p.row(), null);
  await c.tick(500);
  assert.deepEqual(p.row(), { kind: 'waiting' });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, 'http://127.0.0.1:7777/v1/chat/completions');
  f.calls[0].resolve(reply('navigate', { target: 'decisions' }));
  await flush();
  assert.deepEqual(p.row(), {
    kind: 'guess',
    meta: 'Guessed · qwen3:8b',
    choices: [
      {
        kind: 'do',
        action: { kind: 'navigate', to: { kind: 'page', page: PAGES.find((x) => x.id === 'inbox') } },
        line: 'Open Decisions',
        confirm: false,
      },
    ],
  });
});

test('a guessed archive still waits for a second Enter, and a guessed thread goes through the same finding', async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type('get rid of the docs one please');
  await c.tick(500);
  f.calls[0].resolve(reply('archive', { thread: 'old docs' }));
  await flush();
  assert.deepEqual(p.row().choices.map((x) => [x.line, x.confirm]), [['Archive Old docs · ↩ twice', true]]);
});

test("a tool call naming a thread that doesn't exist, or no tool call, gives \"The model didn't find a command in that.\"", async () => {
  for (const answer of [reply('send_to_thread', { thread: 'zzz qqq', message: 'run the tests' }), noCall]) {
    const c = clock();
    const f = fakeFetch();
    const p = palette(c, f);
    p.type('have the zzz qqq one run the tests');
    await c.tick(500);
    f.calls[0].resolve(answer);
    await flush();
    assert.deepEqual(p.row(), { kind: 'nothing', line: "The model didn't find a command in that." });
  }
});

test('a fetch that never resolves gives the unreachable line at 4 s', async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type(DECIDE);
  await c.tick(500);
  await c.tick(3999);
  assert.deepEqual(p.row(), { kind: 'waiting' });
  await c.tick(1);
  assert.deepEqual(p.row(), { kind: 'unreachable', line: "The model didn't answer. Search results below." });
  // And the request was aborted.
  assert.equal(f.calls[0].init.signal.aborted, true);
});

test('a fetch that rejects gives the unreachable line at once', async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type(DECIDE);
  await c.tick(500);
  f.calls[0].reject(new TypeError('Load failed'));
  await flush();
  assert.equal(c.now(), 500);
  assert.deepEqual(p.row(), { kind: 'unreachable', line: "The model didn't answer. Search results below." });
});

test("a reply that isn't OK (the model isn't there) is unreachable too, and says why", async () => {
  const c = clock();
  const f = fakeFetch();
  const got = askModel(DECIDE, world, on, { fetch: f.fetch, after: c.after, now: c.now });
  f.calls[0].resolve({ ok: false, status: 404, json: async () => ({}) });
  assert.deepEqual(await got, { kind: 'unreachable', line: "The model didn't answer. Search results below.", why: 'HTTP 404', ms: 0 });
});

test("two texts typed, the first's answer arriving after the second: the first answer is dropped", async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type(DECIDE);
  await c.tick(500);
  p.type('bring up the stuff that is running');
  // One request at a time: the first is stopped when the text moves on.
  assert.equal(f.calls[0].init.signal.aborted, true);
  await c.tick(500);
  assert.equal(f.calls.length, 2);
  f.calls[1].resolve(reply('navigate', { target: 'working', kind: 'page' }));
  await flush();
  f.calls[0].resolve(reply('navigate', { target: 'decisions' }));
  await flush();
  assert.deepEqual(p.row().choices.map((x) => x.line), ['Open Threads › Working']);
  // Nothing was ever shown for the first text but waiting.
  assert.deepEqual(
    p.shown.filter((s) => s.text === DECIDE && s.row).map((s) => s.row.kind),
    ['waiting'],
  );
});

test('typing again before the pause ends asks once, for the last text', async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type('bring up the');
  await c.tick(300);
  p.type('bring up the stuff');
  await c.tick(300);
  assert.equal(f.calls.length, 0);
  await c.tick(200);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body.messages[1].content, 'bring up the stuff');
});

test('fetch is never called when the parser found a command, when the fallback is off, or with fewer than 3 words', async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type('go to garden');
  await c.tick(1000);
  p.type('Open the matrix.');
  await c.tick(1000);
  p.type('tell blog redesign to run the tests');
  await c.tick(1000);
  p.type('decide stuff');
  await c.tick(1000);
  const off = palette(c, f, { ...on, on: false });
  off.type(DECIDE);
  await c.tick(1000);
  assert.equal(f.calls.length, 0);
  assert.equal(p.row(), null);
  // The same two words with a third are asked.
  p.type('decide stuff now');
  await c.tick(500);
  assert.equal(f.calls.length, 1);
});

test('a verb whose target the parser missed is asked about too', async () => {
  const c = clock();
  const f = fakeFetch();
  const p = palette(c, f);
  p.type('open the thing about the blog look');
  await c.tick(500);
  assert.equal(f.calls.length, 1);
});

test('the request carries the six tools, the names, temperature 0 and /no_think', () => {
  const body = requestBody('  bring up the stuff I have to decide ', world, 'qwen3:8b');
  assert.equal(body.model, 'qwen3:8b');
  assert.equal(body.temperature, 0);
  assert.equal(body.reasoning_effort, 'none');
  assert.deepEqual(
    body.tools.map((t) => t.function.name),
    ['navigate', 'start_task', 'send_to_thread', 'mark_done', 'archive', 'answer_decision'],
  );
  assert.deepEqual(body.tools[0].function.parameters.required, ['target']);
  const [system, user] = body.messages;
  assert.equal(user.content, 'bring up the stuff I have to decide');
  assert.equal(system.role, 'system');
  assert.match(system.content, /Projects: garden; blog\n/);
  assert.match(system.content, /Threads \(name, project\): Blog redesign \(blog\); Old docs \(garden\)\n/);
  assert.match(system.content, /Pages: Threads; Threads › Needs you; .*Decisions; .*Map\n/);
  assert.match(system.content, /Settings tabs: Appearance; .*Terminal app; Projects\n/);
  assert.match(system.content, /Open thread: Old docs\n/);
  assert.ok(system.content.endsWith('/no_think'));
});

test('the system prompt names at most 100 threads, the most recent first', () => {
  const many = Array.from({ length: 120 }, (_, i) => thread(`t${i}`, `Thread ${i}`, 'p-blog', 'blog', { recentAt: i }));
  const { messages } = requestBody('x y z', { ...world, threads: many }, 'qwen3:8b');
  const line = messages[0].content.split('\n').find((l) => l.startsWith('Threads'));
  const names = line.slice(line.indexOf(':') + 2).split('; ');
  assert.equal(names.length, 100);
  assert.equal(names[0], 'Thread 119 (blog)');
  assert.equal(names[99], 'Thread 20 (blog)');
});

test('opening ⌘K warms the model up at most once a minute, silently, and not when off', async () => {
  const c = clock();
  const f = fakeFetch();
  let last = -Infinity;
  last = warmUp(on, { fetch: f.fetch, now: c.now }, last);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, 'http://127.0.0.1:7777/api/generate');
  assert.deepEqual(f.calls[0].body, { model: 'qwen3:8b' });
  f.calls[0].reject(new TypeError('offline'));
  await c.tick(59_000);
  last = warmUp(on, { fetch: f.fetch, now: c.now }, last);
  assert.equal(f.calls.length, 1);
  await c.tick(1000);
  last = warmUp(on, { fetch: f.fetch, now: c.now }, last);
  assert.equal(f.calls.length, 2);
  await c.tick(120_000);
  warmUp({ ...on, on: false }, { fetch: f.fetch, now: c.now }, last);
  assert.equal(f.calls.length, 2);
});

test('nothing is sent while the fallback is off or has no address: not the words, not a warm-up, not a Test', async () => {
  for (const settings of [modelSettings({}), { ...on, on: false }, { ...on, endpoint: '' }, { ...on, endpoint: '  ' }, modelSettings({ intentModel: { on: true } })]) {
    const c = clock();
    const f = fakeFetch();
    const p = palette(c, f, settings);
    p.type(DECIDE);
    await c.tick(5000);
    assert.equal(p.row(), null);
    assert.equal(warmUp(settings, { fetch: f.fetch, now: c.now }, -Infinity), -Infinity);
    const got = await askModel('open the matrix', world, settings, { fetch: f.fetch, after: c.after, now: c.now });
    assert.equal(got.kind, 'unreachable');
    assert.equal(got.why, settings.on ? 'no address set' : "it's off");
    assert.equal(f.calls.length, 0);
  }
});

test('the fallback is off with no address until set, and an address saved before that stays in use', () => {
  assert.deepEqual(modelSettings({}), { on: false, endpoint: '', model: 'qwen3:8b' });
  assert.deepEqual(modelSettings({ intentModel: { on: true } }), { on: true, endpoint: '', model: 'qwen3:8b' });
  assert.equal(modelSettings({ intentModel: { model: 'qwen3:14b' } }).on, false);
  assert.deepEqual(modelSettings({ intentModel: { endpoint: 'http://127.0.0.1:7777' } }), { on: true, endpoint: 'http://127.0.0.1:7777', model: 'qwen3:8b' });
  assert.deepEqual(modelSettings({ intentModel: { on: false, endpoint: ' http://127.0.0.1:7777/ ', model: '' } }), {
    on: false,
    endpoint: 'http://127.0.0.1:7777/',
    model: 'qwen3:8b',
  });
});

test('a guessed answer goes to the open thread; a start names its project and brief', async () => {
  const c = clock();
  const deps = (f) => ({ fetch: f.fetch, after: c.after, now: c.now });
  let f = fakeFetch();
  let got = askModel('go with the second option on two', world, on, deps(f));
  f.calls[0].resolve(reply('answer_decision', { answers: [{ n: 2, letter: 'b' }] }));
  const answered = await got;
  assert.deepEqual(answered.intent.action, { kind: 'answerDecision', thread: 't-docs', threadName: 'Old docs', answers: [{ n: 2, letter: 'B' }] });
  f = fakeFetch();
  got = askModel('in garden fix the login redirect', world, on, deps(f));
  f.calls[0].resolve(reply('start_task', { project: 'garden', brief: 'fix the login redirect' }));
  assert.equal((await got).intent.line, 'Start “fix the login redirect” in garden');
});
