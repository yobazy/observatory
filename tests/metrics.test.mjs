// Workflow metrics (S79): no content gets into an event, and the queue that
// holds them for pc keeps, drops and resends them as it should.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanEvent, durationText, makeEvent, token } from '../src/nebula/metricsSchema.ts';
import { MetricsQueue } from '../src/nebula/metricsQueue.ts';
import { homeLines, homeSpans, taskLines } from '../src/nebula/metricsRows.ts';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const DAY = 86_400_000;
const ev = (over = {}) => ({ t: NOW - 1000, app: 'phone', sid: 'a1b2c3d4', k: 'action', n: 'reply.send', ...over });

test('an event of tokens, counts and a flag is kept as it is', () => {
  const e = ev({ v: '0.21.0', m: 'pc', ok: false, step: 'worktree', via: 'reader', from: 'thread', kind: 'claude', ms: 1200, c: 3 });
  assert.deepEqual(cleanEvent(e, NOW), e);
});

test('a path, a sentence, a capital, a backslash or a long string in any field drops the event', () => {
  for (const [field, value] of [
    ['n', '/Users/bazil/Programming/secret-project'],
    ['n', 'src/app.tsx'],
    ['kind', 'C:\\Users\\bazil'],
    ['from', 'Fix the login bug'],
    ['step', 'Hello'],
    ['m', "Bazil's Mac"],
    ['via', 'reader view'],
    ['kind', 'x'.repeat(41)],
    ['sid', ''],
    ['n', '~/notes.md'],
  ]) {
    assert.equal(cleanEvent(ev({ [field]: value }), NOW), null, `${field}: ${value}`);
  }
});

test('a field the schema has no place for drops the event, whatever it holds', () => {
  assert.equal(cleanEvent(ev({ prompt: 'ok' }), NOW), null);
  assert.equal(cleanEvent(ev({ text: 'yes' }), NOW), null);
  assert.equal(cleanEvent(ev({ project: 'p-1' }), NOW), null);
  assert.equal(cleanEvent(ev({ path: 'a' }), NOW), null);
});

test('a bad app, kind, time, duration or count drops the event', () => {
  assert.equal(cleanEvent(ev({ app: 'android' }), NOW), null);
  assert.equal(cleanEvent(ev({ k: 'click' }), NOW), null);
  assert.equal(cleanEvent(ev({ t: NOW - 91 * DAY }), NOW), null);
  assert.equal(cleanEvent(ev({ t: NOW + 2 * DAY }), NOW), null);
  assert.equal(cleanEvent(ev({ ms: -1 }), NOW), null);
  assert.equal(cleanEvent(ev({ ms: 1.5 }), NOW), null);
  assert.equal(cleanEvent(ev({ ms: 8 * DAY }), NOW), null);
  assert.equal(cleanEvent(ev({ c: '3' }), NOW), null);
  assert.equal(cleanEvent(ev({ ok: 'yes' }), NOW), null);
  assert.equal(cleanEvent(ev({ t: NOW - 89 * DAY }), NOW)?.t, NOW - 89 * DAY);
  assert.equal(cleanEvent(null, NOW), null);
  assert.equal(cleanEvent(['action'], NOW), null);
});

test('a machine name is made a token, or nothing when none of it is left', () => {
  assert.equal(token("Bazil's MacBook Pro"), 'bazil-s-macbook-pro');
  assert.equal(token('pc'), 'pc');
  assert.equal(token('  --Studio--  '), 'studio');
  assert.equal(token('日本'), null);
  assert.equal(token(''), null);
  assert.equal(token('a'.repeat(60)), 'a'.repeat(40));
});

test('makeEvent leaves out unset fields and rounds a duration', () => {
  const e = makeEvent({ app: 'desktop', sid: 'deadbeef', v: '0.21.0' }, 'timing', 'task.opened', { ms: 1234.6, via: undefined, step: '' }, NOW);
  assert.deepEqual(e, { t: NOW, app: 'desktop', sid: 'deadbeef', v: '0.21.0', k: 'timing', n: 'task.opened', ms: 1235 });
});

test('durations read as the report says them', () => {
  assert.deepEqual([850, 12_000, 80_000, 240_000, 3_900_000, null].map(durationText), ['850ms', '12s', '1m 20s', '4m', '1h 5m', '–']);
});

// ---- the queue ----

function queue(over = {}) {
  const sent = [];
  let fail = false;
  const saves = [];
  const q = new MetricsQueue({
    send: async (b) => {
      if (fail) throw new Error('offline');
      sent.push(b);
    },
    save: (s) => saves.push(JSON.parse(JSON.stringify(s))),
    now: () => NOW,
    random: () => 0.5,
    ...over,
  });
  return { q, sent, saves, setFail: (f) => (fail = f) };
}

test('the queue drops an event with content in it and keeps the rest', async () => {
  const { q, sent } = queue();
  q.push(ev({ n: 'thread' }));
  q.push(ev({ n: '/Users/me/secret' }));
  q.push(ev({ n: 'home', note: 'hi' }));
  assert.equal(q.size, 1);
  assert.equal(await q.flush(), true);
  assert.deepEqual(sent.map((b) => b.events.map((e) => e.n)), [['thread']]);
});

test('a failed send keeps its batch and sends it again with the same id', async () => {
  const { q, sent, setFail } = queue({ batchMax: 2 });
  for (const n of ['a', 'b', 'c']) q.push(ev({ n }));
  setFail(true);
  assert.equal(await q.flush(), false);
  assert.equal(q.size, 3);
  q.push(ev({ n: 'd' }));
  setFail(false);
  assert.equal(await q.flush(), true);
  assert.equal(q.size, 0);
  assert.deepEqual(sent.map((b) => b.events.map((e) => e.n)), [['a', 'b'], ['c', 'd']]);
  // The first batch's id is the one made before the failure.
  assert.equal(sent[0].batch, 'b8888888888888888');
});

test('past the cap the oldest go, a batch waiting to be sent first', async () => {
  const { q, sent, setFail } = queue({ cap: 3, batchMax: 2 });
  for (const n of ['a', 'b', 'c']) q.push(ev({ n }));
  setFail(true);
  await q.flush(); // a, b now wait as a batch
  q.push(ev({ n: 'd' }));
  q.push(ev({ n: 'e' }));
  setFail(false);
  await q.flush();
  assert.deepEqual(sent.flatMap((b) => b.events.map((e) => e.n)), ['c', 'd', 'e']);
});

test('turned off, the queue drops what it held and takes and sends nothing', async () => {
  const { q, sent, saves, setFail } = queue();
  q.push(ev({ n: 'a' }));
  setFail(true);
  await q.flush();
  q.setOn(false);
  assert.equal(q.size, 0);
  assert.deepEqual(saves.at(-1), { events: [], pending: null });
  q.push(ev({ n: 'b' }));
  setFail(false);
  assert.equal(await q.flush(), true);
  assert.deepEqual(sent, []);
  q.setOn(true);
  q.push(ev({ n: 'c' }));
  await q.flush();
  assert.deepEqual(sent.map((b) => b.events.map((e) => e.n)), [['c']]);
});

test('what a launch before kept comes back, its batch with its id, its content cleaned again', async () => {
  const { q, sent } = queue();
  q.restore({
    events: [ev({ n: 'later' }), ev({ n: 'Some prose here' })],
    pending: { batch: 'bkept', events: [ev({ n: 'first' })] },
  });
  assert.equal(q.size, 2);
  await q.flush();
  assert.deepEqual(sent, [
    { batch: 'bkept', events: [ev({ n: 'first' })] },
    { batch: 'b8888888888888888', events: [ev({ n: 'later' })] },
  ]);
});

test('two flushes at once send each batch once', async () => {
  let release;
  const sent = [];
  const q = new MetricsQueue({ send: (b) => new Promise((r) => (release = () => (sent.push(b), r()))), now: () => NOW });
  q.push(ev());
  const one = q.flush();
  const two = q.flush();
  release();
  assert.equal(await one, true);
  assert.equal(await two, true);
  assert.equal(sent.length, 1);
});

// ---- the signals both apps read their events from ----

import { Signals, isAnswerInput } from '../src/nebula/metricsSignals.ts';

function signals() {
  let at = NOW;
  const out = [];
  const s = new Signals((k, n, f = {}) => out.push({ k, n, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) }), () => at);
  return { s, out, tick: (ms) => (at += ms) };
}

test('each screen is noted as you leave it, with the time on it', () => {
  const { s, out, tick } = signals();
  s.setScreen('home');
  tick(4000);
  s.setScreen('thread');
  tick(2500);
  s.setScreen('thread');
  s.setScreen(null);
  assert.deepEqual(out, [
    { k: 'screen', n: 'home', ms: 4000 },
    { k: 'screen', n: 'thread', ms: 2500 },
  ]);
});

test('a waiting thread opened counts once per wait, and its terminal from the reader is a fallback', () => {
  const { s, out } = signals();
  const t = { key: 'pc/agent-1', waiting: true, since: NOW - 60_000, m: 'pc' };
  s.threadShown(t, 'reader', 'home');
  s.threadShown(t, 'reader', 'home');
  s.threadShown(t, 'terminal', 'thread');
  s.threadShown(t, 'reader', 'terminal');
  // Its terminal from a list or another terminal isn't a fallback.
  s.threadShown(t, 'terminal', 'projects');
  s.threadHidden();
  s.threadShown(t, 'reader', 'home');
  // Waiting again while it's on screen isn't opening it; coming back to it is.
  s.threadShown({ ...t, since: NOW }, 'reader', 'home');
  s.threadHidden();
  s.threadShown({ ...t, since: NOW }, 'reader', 'home');
  assert.deepEqual(out, [
    { k: 'action', n: 'needs_you.open', m: 'pc' },
    { k: 'action', n: 'terminal.open', from: 'thread', via: 'waiting', ok: true, m: 'pc' },
    { k: 'action', n: 'needs_you.open', m: 'pc' },
  ]);
});

test("a thread's terminal opened from the phone's Decisions or Tasks tab is a fallback from the reader", () => {
  for (const from of ['decisions', 'tasks']) {
    const { s, out } = signals();
    s.threadShown({ key: 'pc/agent-2', waiting: true, since: NOW - 30_000, m: 'pc' }, 'terminal', from);
    assert.deepEqual(out, [
      { k: 'action', n: 'needs_you.open', m: 'pc' },
      { k: 'action', n: 'terminal.open', from, via: 'waiting', ok: true, m: 'pc' },
    ]);
  }
});

test('the first answer to a wait is timed from when it began, and says where it came from', () => {
  const { s, out, tick } = signals();
  const t = { key: 'agent-4', waiting: true, since: NOW - 90_000 };
  s.input(t, '\x1b[B', 'terminal');
  s.input(t, '\x1b[I', 'terminal');
  s.input(t, '\x1b', 'terminal');
  tick(10_000);
  s.input(t, '1', 'reader');
  s.input(t, '\r', 'terminal');
  s.input({ ...t, waiting: false }, 'more', 'reader');
  assert.deepEqual(out, [
    { k: 'action', n: 'prompt.answer', via: 'reader' },
    { k: 'timing', n: 'needs_you.answered', ms: 100_000, via: 'reader' },
  ]);
});

test('typed keys and Enter answer; arrows, focus reports, a terminal reply and Esc alone do not', () => {
  assert.deepEqual(
    ['y', '\r', 'hello', '\x1b[200~two\nlines\x1b[201~', '\x1b[A', '\x1b[O', '\x1b[?1;2c', '\x1b]11;rgb:0000/0000/0000\x07', '\x1b'].map(isAnswerInput),
    [true, true, true, true, false, false, false, false, false],
  );
});

test("a Start's thread coming on screen is timed; one opened later than 10 minutes isn't", () => {
  const { s, out, tick } = signals();
  s.taskStarted('pc/agent-9');
  s.taskStarted('pc/agent-10');
  tick(1800);
  s.threadShown({ key: 'pc/agent-9', waiting: false, since: 0 }, 'reader', 'new_task');
  tick(11 * 60_000);
  s.threadShown({ key: 'pc/agent-10', waiting: false, since: 0 }, 'reader', 'home');
  assert.deepEqual(out, [{ k: 'timing', n: 'task.opened', ms: 1800 }]);
});

test("a dropped link is timed until it's back; one closed for the background isn't a drop", () => {
  const { s, out, tick } = signals();
  s.link('pc', false);
  tick(5000);
  s.link('pc', false);
  tick(7000);
  s.link('pc', true);
  s.link('pc', true);
  s.link('mac', false);
  s.forgetLinks();
  tick(60_000);
  s.link('mac', true);
  s.firstContent(900);
  s.firstContent(1200);
  assert.deepEqual(out, [
    { k: 'conn', n: 'reconnect', ms: 12_000, m: 'pc' },
    { k: 'timing', n: 'first_content', ms: 900 },
  ]);
});

test('a batch is kept the moment it is made and sent, so a launch after sends nothing twice', async () => {
  const kept = [];
  const sent = [];
  const q = new MetricsQueue({ send: async (b) => void sent.push(b), save: (s, now) => kept.push({ now, n: s.events.length, pending: s.pending?.batch ?? null }), now: () => NOW, random: () => 0.5 });
  q.push(ev({ n: 'a' }));
  await q.flush();
  assert.deepEqual(kept, [
    { now: false, n: 1, pending: null },
    { now: true, n: 0, pending: 'b8888888888888888' },
    { now: true, n: 0, pending: null },
  ]);
  // What a restart right after finds: nothing to send again.
  const again = [];
  const next = new MetricsQueue({ send: async (b) => void again.push(b), now: () => NOW });
  next.restore({ events: [], pending: null });
  await next.flush();
  assert.deepEqual(again, []);
});

test('the Metrics tiles compare with the period before only when there is one', async () => {
  const { changes } = await import('../src/nebula/metricsChange.ts');
  const day = (n) => ({ day: '2026-12-01', desktop: n, web: 0, phone: 0 });
  const s = (days, daily, opened, started, terminal, medianMs, count) => ({
    days, source: 'hub', daily, answer: { count, medianMs },
    funnels: [{ name: 'new_task', steps: [{ name: 'opened', count: opened }, { name: 'started', count: started }] }],
    fallbacks: [{ count: terminal }],
  });
  const week = Array(7).fill(day(5));
  const now = s(7, week, 10, 8, 4, 60_000, 20);
  // The week before: 20 opened and 10 started, 9 times to the terminal.
  assert.deepEqual(changes(now, s(14, [...week, ...week], 30, 18, 13, 120_000, 50)), {
    answer: 'quicker than over 14 days: 2m',
    started: 'up from 50% in the 7 days before',
    terminal: '5 fewer than the 7 days before',
  });
  const none = { answer: null, started: null, terminal: null };
  // Counting had only just begun, or the two were counted in different places.
  assert.deepEqual(changes(now, s(14, [...Array(5).fill(day(0)), day(3), day(3), ...week], 30, 18, 13, 120_000, 50)), none);
  assert.deepEqual(changes(now, { ...s(14, [...week, ...week], 30, 18, 13, 120_000, 50), source: 'local' }), none);
});

test('a screen is one line whatever it is opened on, and an error says where and when', async () => {
  const { screenLines, errorPlace, lastDay } = await import('../src/nebula/metricsRows.ts');
  const row = (app, name, opens, medianMs, totalMs) => ({ app, name, opens, medianMs, totalMs });
  const lines = screenLines([row('phone', 'inbox', 5, 90_000, 400), row('desktop', 'usage', 6, null, 50), row('desktop', 'inbox', 9, 12_000, 600)]);
  assert.deepEqual(lines.map((l) => [l.name, l.opens, l.totalMs, l.median, l.apps.map((a) => a.app).join()]), [
    ['inbox', 14, 1000, '12s to 1m 30s', 'desktop,phone'],
    ['usage', 6, 50, '–', 'desktop'],
  ]);
  const e = { app: 'desktop', name: 'js', kind: 'rejection', count: 12 };
  assert.equal(errorPlace({ ...e, version: '0.28.0', screens: [{ name: 'inbox', count: 9 }, { name: 'usage', count: 1 }] }), 'On Decisions (9), Usage (1) · last in 0.28.0');
  assert.equal(errorPlace({ ...e, version: '0.28.0', screens: [] }), 'Last in 0.28.0');
  // Counted by an older server.
  assert.equal(errorPlace(e), null);
  const now = new Date(2026, 2, 1, 0, 30).getTime();
  assert.match(lastDay(new Date(2026, 2, 1, 0, 5).getTime(), now), /12:05/);
  assert.equal(lastDay(new Date(2026, 1, 28, 23, 50).getTime(), now), 'Yesterday');
  assert.equal(lastDay(new Date(2026, 1, 27, 23, 50).getTime(), now), 'Feb 27');
});

test("the tasks' lines say only what there is something to say about", () => {
  const none = { merged: 0, closed: 0, noPr: 0, undone: 0, leadMs: null, satMs: null, reviewed: 0, failedReview: 0, checked: 0, failedChecks: 0, reruns: 0, watched: 0, waited: 0, waitMs: null, back: 0, nudged: 0, agents: [] };
  assert.deepEqual(taskLines(none), []);
  const t = { ...none, merged: 4, leadMs: 7_200_000, satMs: 600_000, reviewed: 3, failedReview: 1, checked: 4, failedChecks: 2, reruns: 3, watched: 2, waited: 1, waitMs: 300_000 };
  assert.deepEqual(
    taskLines(t).map((l) => `${l.what}: ${l.value} ${l.of}`),
    [
      'Start to merge: 2h half were quicker',
      'Finished, waiting to merge: 10m half waited less',
      'Failed a review: 1 of 3 reviewed',
      'Failed a check: 2 of 4 checked, 3 run again',
      'Waited on you: 1 of 2 watched, 5m in the middle one',
      'You wrote again once it was up for review: 0 of 2 watched',
    ],
  );
});

test("Home's lines say what each number is from, and its spans skip the empty ones", () => {
  const took = (count, medianMs, p90Ms = medianMs) => ({ count, medianMs, p90Ms });
  const none = took(0, null);
  const h = {
    reviews: 4, visual: 2, inline: 3, withThread: 1, firstPick: took(4, 5000, 9000), sent: took(4, 20000, 61000), waited: took(4, 3_600_000),
    context: 1, later: 2, returnedDue: 1, returnedEarly: 1, returnedChanged: 0, missing: 1, sends: 5, failed: 1, resumePreview: 2, resumeThread: 1,
    spans: [
      { since: NOW - 2 * DAY, until: NOW - DAY, reviews: 0, inline: 0, firstPick: none, sent: none },
      { since: NOW - DAY, until: NOW, reviews: 4, inline: 3, firstPick: took(4, 5000), sent: took(4, 20000) },
    ],
  };
  const by = Object.fromEntries(homeLines(h).map((l) => [l.what, `${l.value} ${l.of}`]));
  assert.equal(by['Answered without opening the thread'], '75% 3 of 4 shown');
  assert.equal(by['Your time to the first pick'], '5s median of 4, 9 in 10 under 9s');
  assert.equal(by['Put off'], '2 back: 1 when due, 1 early');
  assert.equal(by['Sends that failed'], '1 of 5');
  assert.deepEqual(homeSpans(h).map((s) => s.cells), [['3 of 4', '5s (4)', '20s (4)']]);
  // Nothing shown is no share, not 0%.
  assert.ok(!homeLines({ ...h, reviews: 0, inline: 0 }).some((l) => l.what.startsWith('Answered')));
});
