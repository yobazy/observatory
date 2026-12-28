import test from 'node:test';
import assert from 'node:assert/strict';
import { inLine, stageOf } from '../src/nebula/workStage.ts';
import { latestVerdict, verdictIn } from '../src/nebula/prVerdict.ts';
import { foldPr } from '../src/nebula/prFold.ts';

const th = (status, at = 100) => ({ status, status_changed_at: at });
const pr = (over = {}) => ({ number: 12, state: 'open', checks: 'passing', failing: [], conflicts: false, review: null, threads: [], verdict: null, ...over });
const PASS = { pass: true, problems: null, at: 200 };
const FAIL = { pass: false, problems: 1, at: 200 };
const says = (f) => {
  const s = stageOf({ builder: th('finished'), reviewers: [], pr: null, ...f });
  return s && `${s.stage}: ${s.words}`;
};

test('building, with no more said than is known', () => {
  assert.equal(says({ builder: th('running'), dirty: true }), 'building: ');
  assert.equal(says({ builder: th('running'), ahead: true }), 'building: ');
  // Nothing made yet: it may only be answering a question.
  assert.equal(says({ builder: th('running') }), null);
  assert.equal(says({ builder: th('running'), pr: pr({ state: 'draft', checks: 'pending' }) }), 'building: #12 draft');
  assert.equal(says({ builder: th('running'), dirty: true, pr: pr({ checks: 'failing' }) }), 'building: #12 open');
  assert.equal(says({}), null);
  assert.equal(says({ pr: undefined }), null);
});

test('in review: who is on it, and what happens when nobody is', () => {
  assert.equal(says({ reviewers: [th('running')], pr: pr() }), 'review: a reviewer is reading it');
  assert.equal(says({ reviewers: [th('finished'), th('running')], pr: pr({ verdict: FAIL }) }), 'review: second review under way');
  assert.equal(says({ reviewers: [th('needs_feedback')], pr: pr() }), 'review: its reviewer is waiting on you');
  assert.equal(says({ reviewers: [th('disconnected')], pr: pr() }), 'review: its reviewer was cut off');
  assert.equal(says({ reviewers: [th('terminated', 100)], pr: pr({ verdict: PASS, committedAt: 150 }) }), 'checks: all pass, ready to merge');
  assert.equal(says({ reviewers: [th('finished')], pr: pr() }), 'review: review finished, no verdict on the PR');
  assert.equal(says({ reviewers: [th('finished')], pr: pr({ verdict: undefined }) }), 'review: review finished');
  assert.equal(says({ pr: pr() }), 'review: checks pass, not reviewed yet');
});

test('fixing only while someone is on it', () => {
  const left = { reviewers: [th('finished')], pr: pr({ verdict: FAIL, checks: 'pending' }) };
  assert.equal(says({ ...left, builder: th('running') }), 'fixing: review found 1 problem, fixing');
  assert.equal(says(left), 'review: review found 1 problem');
  assert.equal(says({ ...left, committedAt: 300 }), 'review: changed since its review');
  assert.equal(says({ builder: th('running'), pr: pr({ threads: [{}, {}] }) }), 'fixing: review left 2 comments, fixing');
  assert.equal(says({ builder: th('running'), pr: pr({ review: 'changes' }) }), 'fixing: review asked for changes, fixing');
});

test('checks: running, waiting for the runner, failing, passed', () => {
  const at = (over) => says({ reviewers: [th('finished')], pr: pr({ verdict: PASS, committedAt: 150, ...over }) });
  assert.equal(at({ checks: 'pending' }), 'checks: running');
  assert.equal(at({ checks: 'pending', runnerLine: 3 }), 'checks: waiting for the check runner, 3rd in line');
  assert.equal(at({ checks: 'pending', runnerLine: 0 }), 'checks: waiting for the check runner');
  assert.equal(at({ checks: 'failing', failing: ['e2e'] }), 'checks: e2e failing');
  assert.equal(at({ checks: 'failing', failing: ['e2e', 'lint'] }), 'checks: 2 checks failing');
  assert.equal(at({ conflicts: true }), 'checks: has conflicts to settle');
  assert.equal(at({}), 'checks: all pass, ready to merge');
  // Commits since the pass: nobody has reviewed those. Not known: not claimed.
  assert.equal(at({ committedAt: 250 }), 'review: changed since its review');
  assert.equal(says({ reviewers: [th('finished')], committedAt: 250, pr: pr({ verdict: PASS, committedAt: 150 }) }), 'review: changed since its review');
  assert.equal(at({ committedAt: undefined }), 'checks: all pass');
  assert.equal(foldPr({ number: 1, url: 'u', state: 'OPEN', review: { pullRequest: { commits: { nodes: [{ commit: { committedDate: '2026-12-21T10:00:00Z' } }] } } } }).committedAt, Date.UTC(2026, 11, 21, 10));
  assert.deepEqual([1, 2, 3, 4, 11, 12, 21].map(inLine), ['next in line', '2nd in line', '3rd in line', '4th in line', '11th in line', '12th in line', '21st in line']);
});

test('merged, cleared and closed, whatever its threads are doing', () => {
  assert.equal(says({ builder: th('running'), reviewers: [th('running')], pr: pr({ state: 'merged' }) }), 'merged: #12');
  assert.equal(says({ pr: pr({ state: 'merged' }), cleared: true }), 'cleared: #12');
  assert.equal(says({ pr: pr({ state: 'closed' }) }), 'closed: #12 closed without merging');
});

test('a verdict is a comment that opens with one, by someone who can write to the repo', () => {
  const of = (body) => {
    const v = verdictIn(body, 1);
    return v && [v.pass, v.problems];
  };
  for (const b of ['**Review verdict: PASS**\n\nRead against 1c527c3.', '## Break-in review: PASS on 2a86672', '**Passes: no blocking problems found.** I read the code.', '**Safe to merge: unpairing a phone closes only its sockets.**', '✅ **Good to merge: no blocking problems.**']) assert.deepEqual(of(b), [true, null], b);
  assert.deepEqual(of('**Review verdict: FAIL**, two blocking problems'), [false, 2]);
  assert.deepEqual(of("**Don't merge yet.** 1 bug below."), [false, 1]);
  assert.deepEqual(of('**Fails: the socket stays open.**'), [false, null]);
  // As reviewers here have put it (#644, #664, #667, #586, #458).
  for (const b of ['**Review: not merging yet.** The button holds up, but', '**Not merging yet: New task can name the wrong project.**', '**Review: one fix needed, not merged** (at bfe64321)', '**One fix is needed before merge: × can dismiss tasks.**', 'Fresh review of c13075d6: **not merged, one more thing.** The rest holds up.', 'Review: FAIL\n\nThe total is wrong.']) assert.deepEqual(of(b), [false, null], b);
  for (const b of ['# PR #670 review: FAIL', 'Review of PR #12: FAIL', 'Re-review: FAIL']) assert.deepEqual(of(b), [false, null], b);
  // Passed and held, or nothing to fix: no failure, however it's put.
  for (const b of ['Review: no changes needed before merge', 'No fixes needed before merge.', 'Nothing is needed before merging.', 'Review: nothing needed, not merged (held for you)', 'Review: not merged, on hold. All good.', 'Not merged: labelled hold. Everything holds up.', 'Not merging: it is a draft.', 'Review: no fix needed, not merged', 'Your call needed before merge: the wording.']) assert.equal(of(b), null, b);
  assert.deepEqual(of('Not merged: two bugs, and it is still a draft.'), [false, 2]);
  // Told to end on it, it does, however it opens.
  assert.deepEqual(of('**Blocking: the comment still applies.**\n\nVERDICT: FAIL'), [false, null]);
  assert.deepEqual(of('**No blocking problems.**\n\n**VERDICT: PASS**\n'), [true, null]);
  assert.equal(of('What it asked for is done.\n\nVERDICT: FAIL\n\nwas about 1c527c3.'), null);
  for (const b of ['The first CI run failed on two tests this PR does not touch', 'From #481, which this replaces: one test passes', 'Passing this on to the lead', '']) assert.equal(of(b), null, b);
  const c = (body, minute, authorAssociation = 'OWNER') => ({ body, authorAssociation, createdAt: `2026-12-21T10:0${minute}:00Z` });
  assert.equal(latestVerdict([c('FAIL: x', 1), c('PASS', 2), c('thanks', 3)]).pass, true);
  assert.equal(latestVerdict([c('PASS', 1), c('FAIL', 2, 'NONE')]).pass, true);
});

test('GitHub’s answer carries the verdict and the place in line, or neither', () => {
  const comments = { nodes: [{ body: 'Review: FAIL, 3 bugs', authorAssociation: 'OWNER', createdAt: '2026-12-21T10:00:00Z' }] };
  const got = foldPr({ number: 1, state: 'OPEN', runnerLine: 2, review: { pullRequest: { id: 'x', comments } } });
  assert.deepEqual([got.verdict.pass, got.verdict.problems, got.runnerLine], [false, 3, 2]);
  const older = foldPr({ number: 1, state: 'OPEN', review: { pullRequest: { id: 'x' } } });
  assert.deepEqual([older.verdict, older.runnerLine], [undefined, undefined]);
});
