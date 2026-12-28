// What a thread's label says over its status (standing.ts), the rule the Mac
// and the phone share: by the clock, and by what else is true of the thread.
import test from 'node:test';
import assert from 'node:assert/strict';
import { limitStands, standingOf } from '../src/nebula/standing.ts';
import { stateWord } from '../src/nebula/statusShape.ts';
import { stageOf } from '../src/nebula/workStage.ts';

const MIN = 60_000;
const AT = Date.UTC(2026, 11, 28, 12, 0);
const RESET = AT + 90 * MIN;
/** The machine's continue for the stop at AT, a minute past its reset. */
const auto = (over) => ({ stopAt: AT, text: "You've hit your session limit", resetAt: RESET, at: RESET + MIN, state: 'scheduled', fullAt: AT, ...over });
const stop = (over) => ({ text: "You've hit your session limit", at: AT, ...over });
const stands = (s, now) => limitStands(s, now).stands;

test('a limit stands until it resets, and for good when nobody knows when that is', () => {
  const off = stop({ auto: auto({ state: 'skipped' }) });
  assert.deepEqual(limitStands(off, RESET - 1), { stands: true, until: RESET });
  assert.deepEqual(limitStands(off, RESET), { stands: false, until: null });
  assert.deepEqual(limitStands(stop(), RESET + 1000 * MIN), { stands: true, until: null });
});

test('one that continues by itself stands past the reset until that has gone and been taken up', () => {
  assert.equal(stands(stop({ auto: auto() }), RESET + 30_000), true, 'the minute before it goes');
  // A CLI says its reset in the machine's own clock.
  const at3 = new Date(2026, 11, 28, 15).getTime();
  const text = "You've hit your session limit · resets 3pm";
  const sent = { text, at: at3 - 180 * MIN, auto: auto({ stopAt: at3 - 180 * MIN, text, resetAt: at3, at: at3 + MIN, state: 'sent', sentAt: at3 + MIN }) };
  assert.equal(stands(sent, at3 + MIN + 5_000), true, 'gone, not in its log yet');
  assert.equal(stands(sent, at3 + 10 * MIN), false, 'it never took');
  assert.equal(stands(stop({ auto: auto({ state: 'skipped' }), queued: true }), RESET + 30_000), true, 'you queued it yourself');
});

test('a continue for an earlier stop says nothing of this one', () => {
  const old = auto({ stopAt: AT - 300 * MIN, resetAt: AT - MIN, state: 'scheduled' });
  assert.deepEqual(limitStands(stop({ auto: old }), AT + MIN), { stands: true, until: null });
});

test('a finished thread needs you while it is listed, is at its limit while that stands, and is Done after both', () => {
  const word = (facts, status = 'finished') => {
    const a = { status, archived: false };
    return stateWord({ ...a, unseen: false }, { reason: null, pr: null, standing: standingOf(a, facts) }).text;
  };
  assert.equal(word({ asks: 'card' }), 'Needs you');
  assert.equal(word({ asks: 'card', limit: true }), 'Needs you');
  assert.equal(word({ limit: true }), 'Limit reached');
  assert.equal(word({ limit: false }), 'Done');
  assert.equal(word({}), 'Done');
  assert.equal(word({ asks: 'prompt', limit: true }, 'needs_feedback'), 'Limit reached', "the limit's own menu");
  assert.equal(word({ asks: 'prompt', limit: false }, 'needs_feedback'), 'Needs you', 'reset: it waits for Continue');
  assert.equal(word({ asks: 'prompt' }, 'needs_feedback'), 'Needs you');
});

test('a thread at work says Working over an old question, and one cut off or archived keeps its own word', () => {
  assert.equal(standingOf({ status: 'running', archived: false }, { asks: 'card' }), null);
  assert.equal(standingOf({ status: 'disconnected', archived: false }, { asks: 'card', limit: true }), null);
  assert.equal(standingOf({ status: 'finished', archived: true }, { asks: 'card', limit: true }), null);
});

test('at a limit nebula has not heard of, a thread says so while nebula still calls it working', () => {
  assert.equal(standingOf({ status: 'running', archived: false }, { limit: true }), 'limit');
  assert.equal(standingOf({ status: 'running', archived: false }, { limit: false }), 'needs');
});

test("a stage never has a thread at its limit at work, or its reviewer waiting on you", () => {
  const at = (status, limited) => ({ status, status_changed_at: AT, limited });
  const pr = { number: 7, state: 'draft', checks: 'none', failing: [], conflicts: false, review: null };
  const left = { ...pr, state: 'open', verdict: { pass: false, problems: 2, at: AT - MIN } };
  assert.equal(stageOf({ builder: at('running'), reviewers: [], pr: left }).words, 'review found 2 problems, fixing');
  assert.equal(stageOf({ builder: at('running', true), reviewers: [], pr: left }).words, 'review found 2 problems');
  assert.equal(stageOf({ builder: at('finished'), reviewers: [at('needs_feedback', true)], pr }).words, 'its reviewer is at a usage limit');
  assert.equal(stageOf({ builder: at('finished'), reviewers: [at('needs_feedback')], pr }).words, 'its reviewer is waiting on you');
});
