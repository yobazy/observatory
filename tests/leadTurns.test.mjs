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
/** Settled by an app from before the record listed times. */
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

test('replies without a time go by number, and the record keeps a bounded number of times', () => {
  const l = started();
  l.looks([reply(1, 0), reply(2, 0)]);
  l.looks([reply(1, 0), reply(2, 0), reply(3, 0)]);
  assert.deepEqual([l.ran, l.refused], [['r1', 'r2', 'r3'], []]);
  const long = started();
  const said = Array.from({ length: 2_000 }, (_, i) => reply(i, 10_000 + ((i * 7) % 2_000)));
  long.looks(said.slice(0, 1_500));
  long.looks(said);
  assert.equal(long.ran.length + long.refused.length, 2_000);
  assert.equal(new Set([...long.ran, ...long.refused]).size, 2_000);
  assert.ok(JSON.stringify(long.record()).length < 10_000);
});
