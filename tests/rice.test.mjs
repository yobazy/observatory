import test from 'node:test';
import assert from 'node:assert/strict';
import { patched } from '../src/nebula/ideaList.ts';
import {
  accepted,
  effortLine,
  SCALES,
  stepByKey,
  backlogValue,
  breakdown,
  byScore,
  FIELD_ASKS,
  FIELDS,
  quadrant,
  rank,
  reachOf,
  scoreOf,
  snap,
  split,
  timeFactor,
  withField,
} from '../src/nebula/rice.ts';
import { buildScorePrompt, mergeSuggested, parseScoreReply, toSuggest } from '../src/nebula/riceSuggest.ts';

const today = '2026-12-13';
const idea = (id, o = {}) => ({ id, text: id, project: '/r/shop', createdAt: Number(id.replace(/\D/g, '')) || 0, ...o });
const reach = { '/r/shop': 5, '/r/blog': 2 };

test('a score is reach × impact × confidence ÷ effort, times 2 overdue or 1.5 due soon', () => {
  const soon = scoreOf(idea('a', { rice: { impact: 2, confidence: 0.8, effort: 0.5 }, deadline: '2026-12-15' }), reach, today);
  assert.equal(soon.value, 8);
  assert.deepEqual(soon.time, { factor: 1.5, why: 'due soon' });
  assert.equal(soon.score, 24);
  assert.equal(breakdown(soon), '5 × 2 × 80% ÷ 0.5 × 1.5 due soon = 24');

  const late = scoreOf(idea('b', { rice: { impact: 3, confidence: 0.5, effort: 4 }, deadline: '2026-12-12' }), reach, today);
  assert.deepEqual(late.time, { factor: 2, why: 'overdue' });
  assert.equal(breakdown(late), '5 × 3 × 50% ÷ 4 × 2 overdue = 3.8');

  const neither = scoreOf(idea('c', { rice: { impact: 1, confidence: 1, effort: 1 }, deadline: '2026-12-30' }), reach, today);
  assert.deepEqual(neither.time, { factor: 1, why: null });
  assert.equal(breakdown(neither), '5 × 1 × 100% ÷ 1 = 5');

  // Done ideas have no deadline pressure.
  assert.deepEqual(timeFactor(idea('d', { deadline: '2026-12-01', doneAt: 1 }), today), { factor: 1, why: null });
});

test('reach comes from the idea, else its project, else 1, and says when it is inherited', () => {
  assert.deepEqual(reachOf(idea('a'), reach), { value: 5, inherited: true });
  assert.deepEqual(reachOf(idea('b', { rice: { reach: 10 } }), reach), { value: 10, inherited: false });
  assert.deepEqual(reachOf(idea('c', { project: null }), reach), { value: 1, inherited: true });
  assert.deepEqual(reachOf(idea('d', { project: '/r/new' }), reach), { value: 1, inherited: true });
  assert.deepEqual(reachOf(idea('e'), undefined), { value: 1, inherited: true });
});

test('an idea is unscored until it has impact, confidence and effort', () => {
  assert.equal(scoreOf(idea('a'), reach, today), null);
  assert.equal(scoreOf(idea('b', { rice: { reach: 10, impact: 2, confidence: 1 } }), reach, today), null);
  assert.equal(scoreOf(idea('c', { rice: { impact: 2, confidence: 1, effort: 2 } }), reach, today).score, 5);
});

test('the split is the median of what is scored, or a fixed one under six', () => {
  const five = [1, 2, 3, 4, 5].map((v) => ({ value: v, effort: v }));
  assert.deepEqual(split(five), { value: 2, effort: 1, median: false });
  // Just for you (Reach as it comes): something massive you're fairly sure of, in 15 minutes, can be a quick win; a medium one can't.
  const first = (impact) => quadrant(scoreOf(idea('f', { rice: { impact, confidence: 0.8, effort: 0.25 } }), undefined, today), split([]));
  assert.deepEqual([first(3), first(1)], ['quick', 'fill']);
  const six = [
    { value: 1, effort: 0.25 },
    { value: 2, effort: 0.5 },
    { value: 4, effort: 0.5 },
    { value: 10, effort: 1 },
    { value: 20, effort: 2 },
    { value: 30, effort: 4 },
  ];
  assert.deepEqual(split(six), { value: 7, effort: 0.75, median: true });
  const at = { value: 5, effort: 1 };
  assert.equal(quadrant({ value: 5, effort: 1 }, at), 'quick');
  assert.equal(quadrant({ value: 24, effort: 2 }, at), 'bet');
  assert.equal(quadrant({ value: 2, effort: 0.25 }, at), 'fill');
  assert.equal(quadrant({ value: 0.5, effort: 4 }, at), 'sink');
});

test('the ranking is open scored ideas by score, then the nearest deadline, then the newest', () => {
  const r = (impact, effort) => ({ impact, confidence: 1, effort });
  const list = [
    idea('a1', { rice: r(1, 1) }), // 5
    idea('b2', { rice: r(2, 1) }), // 10
    idea('c3', { rice: r(1, 1), deadline: '2026-12-25' }), // 5, a deadline
    idea('d4', { rice: r(1, 1), deadline: '2026-12-20' }), // 5, a nearer one
    idea('e5', { rice: r(1, 1) }), // 5, newer than a1
    idea('f6', { rice: r(3, 0.25), doneAt: 9 }), // done
    idea('g7'), // unscored
    idea('h8', { rice: r(1, 1), deadline: '2026-12-14' }), // 7.5: due soon
  ];
  assert.deepEqual(rank(list, reach, today).map((x) => x.idea.id), ['b2', 'h8', 'd4', 'c3', 'e5', 'a1']);
  assert.deepEqual(byScore(list, reach, today).map((i) => i.id), ['b2', 'h8', 'd4', 'c3', 'e5', 'a1', 'f6', 'g7']);
});

test('a project backlog is worth the sum of its three best scores', () => {
  assert.equal(backlogValue([4, 30, 1, 12]), 46);
  assert.equal(backlogValue([2.5]), 2.5);
  assert.equal(backlogValue([]), 0);
});

test('a saved score survives a save of anything else, and an idea from before stays unscored', () => {
  const all = [idea('a1', { rice: { reach: 10, impact: 2, confidence: 0.8, effort: 0.5 } }), idea('b2', { priority: 'high' })];
  const edited = patched(all, ['a1'], { text: 'new words', deadline: '2026-12-20', tags: ['ui'] });
  assert.deepEqual(edited[0].rice, { reach: 10, impact: 2, confidence: 0.8, effort: 0.5 });
  assert.equal(edited[0].text, 'new words');
  const done = patched(edited, ['a1', 'b2'], { doneAt: 5 });
  assert.deepEqual(done[0].rice, { reach: 10, impact: 2, confidence: 0.8, effort: 0.5 });
  assert.equal(done[1].rice, undefined);
  assert.equal(scoreOf(done[1], reach, today), null);
  assert.equal(rank([idea('old', { priority: 'low', deadline: '2026-12-01' })], reach, today).length, 0);
});

test('setting a field by hand keeps the others and makes the scores yours; accepting keeps them as they are', () => {
  const suggested = { impact: 2, confidence: 0.8, effort: 1, suggested: true };
  assert.deepEqual(withField(suggested, 'effort', 0.5), { impact: 2, confidence: 0.8, effort: 0.5 });
  assert.deepEqual(withField({ reach: 5, impact: 1 }, 'reach', undefined), { impact: 1 });
  assert.deepEqual(withField(undefined, 'impact', 3), { impact: 3 });
  assert.deepEqual(accepted(suggested), { impact: 2, confidence: 0.8, effort: 1 });
  const all = patched([idea('a1', { rice: suggested })], ['a1'], (i) => ({ rice: withField(i.rice, 'impact', 3) }));
  assert.deepEqual(all[0].rice, { impact: 3, confidence: 0.8, effort: 1 });
});

test('a value off a scale snaps to its nearest step, the lower on a tie', () => {
  assert.equal(snap('effort', 0.7), 0.5);
  assert.equal(snap('effort', 3.1), 4);
  assert.equal(snap('effort', 3), 2);
  assert.equal(snap('impact', 1.5), 1);
  assert.equal(snap('impact', 9), 3);
  assert.equal(snap('confidence', 0.95), 1);
  assert.equal(snap('reach', 7), 5);
  assert.equal(snap('reach', 8), 10);
});

test('the scoring reply lands as suggested scores, snapped, for the ideas sent only', () => {
  const reply = [
    'Here you go:',
    '```json',
    JSON.stringify({
      ideas: [
        { id: 'a1', impact: 2, confidence: 0.8, effort: 0.5 },
        { id: 'b2', impact: 1.4, confidence: '90%', effort: 3.2, reach: 7 },
        { id: 'c3', impact: 'lots', confidence: 1, effort: 1 },
        { id: 'zz', impact: 3, confidence: 1, effort: 0.25 },
        { id: 'd4', impact: 2, confidence: 80, effort: '1' },
        'junk',
        null,
      ],
    }),
    '```',
  ].join('\n');
  const r = parseScoreReply(reply, ['a1', 'b2', 'c3', 'd4']);
  assert.deepEqual(r, {
    ok: true,
    scores: {
      a1: { impact: 2, confidence: 0.8, effort: 0.5, suggested: true },
      b2: { reach: 5, impact: 1, confidence: 0.8, effort: 4, suggested: true },
      d4: { impact: 2, confidence: 0.8, effort: 1, suggested: true },
    },
  });
  assert.deepEqual(parseScoreReply('no idea, sorry', ['a1']), { ok: false, error: 'The scoring reply had no JSON in it.' });
  assert.deepEqual(parseScoreReply('{"scores": []}', ['a1']), { ok: false, error: 'The scoring reply had no "ideas" list.' });
  assert.equal(parseScoreReply('{"ideas": [}', ['a1']).ok, false);
});

test('suggestions never overwrite a score set by hand meanwhile, and keep any field you set', () => {
  const all = [
    idea('a1'),
    idea('b2', { rice: { impact: 3, confidence: 1, effort: 0.25 } }), // scored by hand meanwhile
    idea('c3', { rice: { reach: 10 } }), // its reach set by hand, the rest not
    idea('d4', { doneAt: 3 }),
    idea('e5', { project: '/r/blog' }),
    idea('f6'),
  ];
  const s = (o) => ({ impact: 2, confidence: 0.8, effort: 1, suggested: true, ...o });
  const merged = mergeSuggested(all, { a1: s(), b2: s(), c3: s({ reach: 2 }), d4: s(), e5: s({ reach: 2 }), f6: s({ reach: 10 }) }, reach);
  assert.deepEqual(merged[0].rice, { impact: 2, confidence: 0.8, effort: 1, suggested: true });
  assert.deepEqual(merged[1].rice, { impact: 3, confidence: 1, effort: 0.25 });
  assert.deepEqual(merged[2].rice, { reach: 10, impact: 2, confidence: 0.8, effort: 1, suggested: true });
  assert.equal(merged[3].rice, undefined);
  // The project's own reach isn't copied onto the idea; a different one is.
  assert.deepEqual(merged[4].rice, { impact: 2, confidence: 0.8, effort: 1, suggested: true });
  assert.deepEqual(merged[5].rice, { reach: 10, impact: 2, confidence: 0.8, effort: 1, suggested: true });
});

test('only open unscored ideas are sent, each by id with its project and deadline', () => {
  const all = [
    idea('a1', { text: 'Free  shipping\nover $100', deadline: '2026-12-15' }),
    idea('b2', { rice: { impact: 1, confidence: 1, effort: 1 } }),
    idea('c3', { rice: { impact: 1, confidence: 1, effort: 1, suggested: true } }),
    idea('d4', { startedAs: 'agent-1' }),
    idea('e5', { project: null, rice: { reach: 2 } }),
  ];
  const sent = toSuggest(all);
  assert.deepEqual(sent.map((i) => i.id), ['a1', 'e5']);
  const prompt = buildScorePrompt(
    [
      { repo: '/r/shop', name: 'plantwise', description: 'A plant shop for a client.', taskKinds: ['checkout'], reach: 5 },
      { repo: null, name: 'Unsorted', reach: 1 },
    ],
    sent,
  );
  assert.match(prompt, /^- plantwise \(reach 5\)\n {2}about: A plant shop for a client\.\n {2}kinds of task: checkout$/m);
  assert.match(prompt, /^- \[a1\] Free shipping over \$100\n {2}project: plantwise, due 2026-12-15$/m);
  assert.match(prompt, /^- \[e5\] e5\n {2}project: Unsorted$/m);
  assert.match(prompt, /- effort: 0\.25 \(15 minutes\), 0\.5 \(30 minutes\), 1 \(an hour or two\), 2 \(half a day\), 4 \(a day or more\)/);
});

test('every field says what it measures, Confidence that it pays off', () => {
  for (const f of FIELDS) assert.ok(FIELD_ASKS[f], f);
  assert.match(FIELD_ASKS.confidence, /pays off/);
});

test("a digit picks the chip that says it, and each chip in a field has one of its own", () => {
  assert.equal(stepByKey('impact', '3').chip, '3');
  assert.equal(stepByKey('impact', '1').chip, '1');
  assert.equal(stepByKey('reach', '5').chip, '5');
  assert.equal(stepByKey('confidence', '8').chip, '80%');
  assert.equal(stepByKey('reach', '3'), undefined);
  for (const steps of Object.values(SCALES)) assert.equal(new Set(steps.map((s) => s.key)).size, steps.length);
});

test('the effort line is drawn past the steps on its left, never through one', () => {
  for (const at of [0.25, 0.5, 0.75, 1, 1.5, 2, 2.125, 4])
    for (const { value } of SCALES.effort) assert.equal(value < effortLine(at), value <= at, `${value} at ${at}`);
});
