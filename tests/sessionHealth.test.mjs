import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canResume,
  canStop,
  clockTime,
  compactionLine,
  contextDetail,
  contextLabel,
  contextLevel,
  continueLine,
  dividersAt,
  leftPercent,
  showOnRow,
  tokens,
  usedPercent,
  gather,
  withAllHealth,
  withMachine,
} from '../src/nebula/sessionHealth.ts';

const ctx = (used, window = 200_000, estimated = false) => ({ used, window, model: null, at: 0, estimated });
// Local times, so the words don't depend on the machine's zone.
const AT_304PM = new Date(2026, 11, 13, 15, 4).getTime();
const NOON = new Date(2026, 11, 13, 12, 0).getTime();

test('the meter says what is left, by the percent as shown', () => {
  assert.equal(contextLabel(ctx(76_000)), '62% context left');
  assert.equal(contextLabel(ctx(76_000, 200_000, true)), 'about 62% context left');
  assert.equal(usedPercent(ctx(0)), 0);
  assert.equal(usedPercent(ctx(300_000)), 100, 'never past full');
  assert.equal(leftPercent(ctx(1, 0)), 100, 'no window, nothing used');
  assert.equal(contextDetail(ctx(234_002, 1_000_000)), '234k of 1M tokens');
  assert.equal(contextDetail(ctx(25_003, 1_000_000, true)), '≈25k of 1M tokens');
});

test('the meter warns from 80% used and more strongly from 90%', () => {
  assert.equal(contextLevel(ctx(157_000)), 'ok'); // 78.5% shows as 79
  assert.equal(contextLevel(ctx(159_000)), 'warn'); // 79.5% shows as 80
  assert.equal(contextLevel(ctx(178_000)), 'warn'); // 89
  assert.equal(contextLevel(ctx(179_000)), 'high'); // 89.5 → 90
  assert.equal(showOnRow(ctx(150_000)), false);
  assert.equal(showOnRow(ctx(160_000)), true);
  assert.equal(showOnRow(null), false);
});

test('tokens read short', () => {
  assert.deepEqual(
    [950, 1_000, 9_800, 9_960, 12_400, 234_002, 999_700, 1_000_000, 1_240_000, 12_500_000, 0].map(tokens),
    ['950', '1k', '9.8k', '10k', '12k', '234k', '1M', '1M', '1.2M', '13M', '0'],
  );
});

test('the divider says the sizes before and after, a guess marked', () => {
  assert.equal(compactionLine({ at: 0, before: 234_002, after: 25_003, estimated: true, sentAt: 0 }), 'Context compacted while idle · 234k → ≈25k');
  assert.equal(compactionLine({ at: 0, before: 412_000, after: 31_000, estimated: false, sentAt: 0 }), 'Context compacted while idle · 412k → 31k');
});

test('the auto-continue card says when, that it went, or that it is off', () => {
  const c = { stopAt: 0, text: 'limit', resetAt: AT_304PM - 60_000, at: AT_304PM, state: 'scheduled' };
  assert.equal(clockTime(AT_304PM, NOON), '3:04 pm');
  assert.equal(clockTime(new Date(2026, 11, 13, 0, 5).getTime(), NOON), '12:05 am');
  assert.match(clockTime(AT_304PM + 86_400_000, NOON), /^[A-Z][a-z]{2} 3:04 pm$/, 'another day names it');
  assert.equal(continueLine(c, NOON), 'Auto-continue at 3:04 pm');
  assert.equal(continueLine(c, AT_304PM + 1), 'Continuing now…');
  assert.equal(continueLine({ ...c, state: 'sent', sentAt: AT_304PM }, NOON), 'Continued at 3:04 pm');
  assert.equal(continueLine({ ...c, state: 'skipped', why: 'off for this thread' }, NOON), "Won't auto-continue");
  assert.equal(continueLine({ ...c, state: 'skipped', why: 'off' }, NOON), 'Auto-continue is off in Settings');
  const unknown = { ...c, resetAt: 0, at: 0, state: 'unknown' };
  assert.equal(continueLine(unknown, NOON), 'Reset time not known yet');
  assert.equal(canStop(unknown), true, 'it still continues once the time is known');
  assert.equal(continueLine(null, NOON), null);
  assert.equal(canStop(c), true);
  assert.equal(canResume({ ...c, state: 'skipped', why: 'off for this thread' }), true);
  assert.equal(canResume({ ...c, state: 'skipped', why: 'off' }), false, 'Settings turns that one back on');
});

test("a machine's answer replaces its own threads and leaves the others'", () => {
  const h = (agent, noContinue = false) => ({ agent, context: null, compactions: [], continue: null, noCompact: false, noContinue });
  const map = { mac1: h('mac1'), pc1: h('pc1'), pc2: h('pc2') };
  const out = withMachine(map, [h('pc1', true)], (id) => id.startsWith('pc'));
  assert.deepEqual(out, { mac1: h('mac1'), pc1: h('pc1', true) });
});

test('a divider goes before the recap its compaction wrote, else before what came after', () => {
  // Transcript entries' times are Unix seconds; a compaction's are ms.
  const entries = [
    { at: 1, kind: 'you' },
    { at: 2, kind: 'claude' },
    { at: 3_300, kind: 'summary' },
    { at: 9_000, kind: 'you' },
  ];
  const idle = { at: 3_300_000, before: 234_000, after: 25_000, estimated: true, sentAt: 3_240_000 };
  assert.deepEqual([...dividersAt(entries, [idle]).keys()], [2]);
  // Its recap not in the transcript (a talk-only read): before the next entry.
  assert.deepEqual([...dividersAt(entries.filter((e) => e.kind !== 'summary'), [idle]).keys()], [2]);
  // Nothing after it yet: at the end.
  assert.deepEqual([...dividersAt(entries.slice(0, 2), [idle]).keys()], [2]);
  // A recap from long before isn't its.
  assert.deepEqual([...dividersAt([{ at: 10, kind: 'summary' }, ...entries.slice(0, 2)], [idle]).keys()], [3]);
});

test('threads said all at once are handed over once, in order, the last word on each kept', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const said = (agent, used) => ({ agent, context: { used, window: 200_000, model: null, at: 0, estimated: false } });
  let map = { old: said('old', 1) };
  let times = 0;
  const heard = gather((all) => {
    times++;
    map = withAllHealth(map, all);
  });
  for (let i = 0; i < 846; i++) heard.add(said(`t${i}`, i));
  heard.add(said('t0', 5));
  assert.equal(times, 0);
  t.mock.timers.tick(100);
  assert.equal(times, 1);
  assert.equal(Object.keys(map).length, 847);
  assert.equal(map.t0.context.used, 5);
  // The next one starts a wait of its own; a flush doesn't wait, or come twice.
  heard.add(said('t1', 9));
  heard.flush();
  assert.equal(map.t1.context.used, 9);
  t.mock.timers.tick(100);
  assert.equal(times, 2);
});
