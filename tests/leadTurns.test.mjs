// Every reply of a lead is settled once (carried out, or refused and the lead
// told), whatever its number and time (leadTurns.ts, claimed in leadRecord.ts).
import test from 'node:test';
import assert from 'node:assert/strict';

const { replyToAct } = await import('../src/nebula/leadTurns.ts');
const { claim, newRecord, parseRecord, settle } = await import('../src/nebula/leadRecord.ts');

/** A lead's record on disk, acted on as leadRunner.ts does: look, claim, look
 *  again until there's nothing new. What came of each reply, by its text. */
function lead(record) {
  let r = record;
  const ran = [];
  const refused = [];
  return {
    ran,
    refused,
    record: () => r,
    looks(said, session = 'a') {
      for (let i = 0; ; i++) {
        assert.ok(i < 5, `still finding something new in ${JSON.stringify(said)}`);
        const turn = replyToAct({ status: 'finished', archived: false, status_changed_at: 7 }, { said, of: 7, status: 'finished', session }, r.acted ?? undefined, 0, r.since);
        if (!turn) return;
        ran.push(...turn.texts);
        refused.push(...turn.overtaken.map((o) => o.text));
        r = claim(r, 'me', 1_000, turn, ['MERGE #1']);
        r = parseRecord(JSON.parse(JSON.stringify(settle(r, r.doing))));
      }
    },
  };
}
const started = () => lead(newRecord(0, true));
/** Settled by an app from before the record listed replies. */
const marked = (acted, since = 0) => lead({ ...newRecord(0, true), acted, since });
const reply = (n, at, text = `r${n}`) => ({ n, at, text });

/** Every way to give `count` replies a time out of `times`. */
const timings = (count, times) => (count ? timings(count - 1, times).flatMap((t) => times.map((at) => [...t, at])) : [[]]);

test('every reply runs once, in whatever order their times come, and however many are read at once', () => {
  for (const times of timings(4, [100, 101, 150, 40]))
    for (let cuts = 0; cuts < 8; cuts++) {
      const said = times.map((at, i) => reply(i + 1, at));
      const l = started();
      for (let i = 1; i <= 4; i++) if (i === 4 || cuts & (1 << (i - 1))) l.looks(said.slice(0, i));
      assert.deepEqual([l.ran, l.refused], [['r1', 'r2', 'r3', 'r4'], []], `times ${times}, read at ${cuts}`);
    }
});

test('a session numbered afresh, under its own id or another, settles what it carried over no second time and what is new once', () => {
  for (const times of timings(4, [100, 101, 150, 40]))
    for (const session of ['a', 'b'])
      for (const shift of [-1, 0, 30]) {
        const l = started();
        l.looks(times.slice(0, 2).map((at, i) => reply(i + 5, at, `r${i + 1}`)));
        const again = times.map((at, i) => reply(i + 1 + shift, at, `r${i + 1}`));
        const why = `times ${times}, session ${session}, shift ${shift}`;
        l.looks(again.slice(0, 2), session);
        assert.deepEqual([l.ran, l.refused], [['r1', 'r2'], []], why);
        l.looks(again, session);
        assert.deepEqual([...l.ran, ...l.refused].sort(), ['r1', 'r2', 'r3', 'r4'], why);
      }
});

test('a clock put right after running ahead: what the lead says until it catches up is carried out', () => {
  const l = started();
  const said = [reply(1, 5_000), reply(2, 100), reply(3, 110), reply(4, 120)];
  for (let i = 1; i <= 4; i++) l.looks(said.slice(0, i));
  assert.deepEqual([l.ran, l.refused], [['r1', 'r2', 'r3', 'r4'], []]);
});

test('a record begun, or left by an older app, under a clock that ran ahead: one refusal, then the lead is heard again', () => {
  for (const l of [marked(null, 5_000), marked({ n: 0, at: 5_000, session: 'a' })]) {
    const said = [reply(1, 100), reply(2, 110), reply(3, 120)];
    for (let i = 1; i <= 3; i++) l.looks(said.slice(0, i));
    assert.deepEqual([l.ran, l.refused], [['r2', 'r3'], ['r1']]);
  }
});

test('the same words in the same second as a settled reply never run again, and hide no other reply, whatever the numbers', () => {
  const M = (n, at = 100) => reply(n, at, 'MERGE #12');
  const cases = [
    // Said again, or logged again: there's no telling.
    [[M(1), reply(2, 100, 'ok')], [M(1), reply(2, 100, 'ok'), M(3)], ['MERGE #12', 'ok'], ['MERGE #12']],
    [[M(1), reply(2, 200, 'ok')], [M(1), reply(2, 200, 'ok'), M(3)], ['MERGE #12', 'ok'], ['MERGE #12']],
    // Two alike, renumbered so that one is where the other was.
    [[M(1), M(2)], [M(2), M(3)], ['MERGE #12', 'MERGE #12'], []],
    [[M(1, 0), M(2, 0)], [M(2, 0), M(3, 0)], ['MERGE #12', 'MERGE #12'], ['MERGE #12']],
    // Renumbered lower, with a new reply between it and one just like it.
    [[M(4)], [M(2), reply(3, 100, 'NEW'), M(4)], ['MERGE #12', 'NEW'], ['MERGE #12']],
  ];
  for (const [first, then, ran, refused] of cases) {
    const l = started();
    l.looks(first);
    l.looks(then);
    assert.deepEqual([l.ran, l.refused], [ran, refused], JSON.stringify(then));
  }
});

test('a record whose time is not a number is read as having none', () => {
  const r = parseRecord({ ...newRecord(0, true), acted: { n: 1, at: 'z', session: 'a', settled: ['1.a', 2], from: 0 } });
  assert.deepEqual(r.acted, { n: 1, session: 'a' });
});

test('a record left by the app that went round in circles: nothing in it runs again, and it goes on from there', () => {
  // It had carried out both, and kept whichever it did last.
  for (const acted of [{ n: 1, at: 100, session: 'a' }, { n: 2, at: 50, session: 'a' }]) {
    const l = marked(acted);
    const said = [reply(1, 100), reply(2, 50)];
    l.looks(said);
    assert.deepEqual([l.ran, l.refused.length], [[], 1]);
    l.looks([...said, reply(3, 120)]);
    assert.deepEqual(l.ran, ['r3']);
  }
});

test('old replies this record never saw, brought in by another session, are refused and not run', () => {
  const l = started();
  l.looks([reply(1, 100)]);
  l.looks([reply(1, 90, 'old'), reply(2, 100, 'r1'), reply(3, 120, 'new')], 'b');
  assert.deepEqual([l.ran, l.refused], [['r1', 'new'], ['old']]);
});

test('a clock set back, a new session, then the older one brought back: nothing runs again', () => {
  const l = started();
  const a = [reply(2, 200, 'a2'), reply(4, 50, 'a4')];
  const b = [reply(1, 60, 'b1'), reply(3, 70, 'b3')];
  l.looks(a, 'a');
  l.looks(b.slice(0, 1), 'b');
  l.looks(b, 'b');
  l.looks(a, 'a');
  l.looks([...a, reply(6, 300, 'a6')], 'a');
  l.looks(b, 'b');
  assert.deepEqual([l.ran, l.refused], [['a2', 'a4', 'b3', 'a6'], ['b1']]);
});

test('a new reply in the second of one settled is told to the lead, in a new session or a log cut short', () => {
  for (const session of ['a', 'b']) {
    const l = started();
    l.looks([reply(1, 90), reply(2, 100)]);
    l.looks([reply(0, 100, 'new')], session);
    assert.deepEqual([l.ran, l.refused], [['r1', 'r2'], ['new']], session);
  }
});

test('the same replies read a little differently, under new numbers, are not run again', () => {
  const l = started();
  l.looks([reply(1, 100, 'MERGE #12: ok'), reply(2, 90, 'MERGE #13: ok')]);
  l.looks([reply(31, 100, 'MERGE #12: ok.'), reply(32, 90, 'MERGE #13: ok.')]);
  assert.equal(l.ran.length, 2);
});

/** The same numbers every run, from 0 up to `k`. */
function dice(seed) {
  let s = seed;
  return (k) => {
    s = (Math.imul(s, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((s / 0x80000000) * k);
  };
}

test('replies at random, with clocks going back, logs cut short, renumbered and copied, and sessions changing: each is run once or refused once', () => {
  const roll = dice(482);
  for (let game = 0; game < 4_000; game++) {
    const l = started();
    const logs = [[]];
    let [cur, t, id] = [0, 1_000, 0];
    const steps = [];
    for (let i = 2 + roll(7); i > 0; i--) {
      const what = roll(10);
      if (what === 0) cur = logs.push([]) - 1;
      if (what === 1) cur = logs.push(logs[cur].map((r, j) => ({ ...r, n: 2 * j + roll(2) }))) - 1;
      if (what === 2) cur = roll(logs.length);
      if (what === 3) logs[cur] = logs[cur].slice(roll(logs[cur].length + 1)).map((r, n) => ({ ...r, n }));
      if (what === 4) logs[cur] = logs[cur].map((r) => ({ ...r, n: r.n + 3 }));
      for (let k = roll(4); k > 0; k--) {
        t += roll(3) ? roll(20) : -roll(100);
        logs[cur].push(reply((logs[cur].at(-1)?.n ?? -1) + 1 + roll(3), t, `r${id++}`));
      }
      steps.push([cur, logs[cur].map((r) => [r.n, r.at, r.text])]);
      l.looks(logs[cur], `s${cur}`);
    }
    const all = Array.from({ length: id }, (_, i) => `r${i}`);
    assert.deepEqual([...l.ran, ...l.refused].sort(), all.sort(), JSON.stringify(steps));
  }
});

test('replies without a time go by number, and the record keeps a bounded number of replies', () => {
  const l = started();
  l.looks([reply(1, 0), reply(2, 0)]);
  l.looks([reply(1, 0), reply(2, 0), reply(3, 0)]);
  assert.deepEqual([l.ran, l.refused], [['r1', 'r2', 'r3'], []]);
  // A log is read back 600 entries at most, its oldest dropped as it grows.
  const long = started();
  const said = Array.from({ length: 3_000 }, (_, i) => reply(i, 10_000 + ((i * 7) % 3_000)));
  for (let i = 100; i <= 3_000; i += 100) long.looks(said.slice(Math.max(0, i - 600), i));
  assert.equal(long.ran.length + long.refused.length, 3_000);
  assert.equal(new Set([...long.ran, ...long.refused]).size, 3_000);
  assert.equal(long.record().acted.settled.length, 1_000);
});

test('the clock went back and the session numbered its replies afresh: a reply in the second of one settled is still acted on, whatever came before', () => {
  // Every way for three settled replies and three after them to share two
  // seconds, the later ones numbered from anywhere.
  for (const before of timings(3, [100, 101]))
    for (const after of timings(3, [100, 101]))
      for (const from of [0, 1, 7]) {
        const l = lead(newRecord(0, true));
        const old = before.map((at, i) => reply(i, at, `old${i}`));
        l.looks(old);
        const fresh = after.map((at, i) => reply(from + i, at, `new${i}`));
        l.looks(fresh, 'b');
        const all = [...l.ran, ...l.refused].sort();
        assert.deepEqual(all, ['new0', 'new1', 'new2', 'old0', 'old1', 'old2'], JSON.stringify({ before, after, from }));
      }
});
