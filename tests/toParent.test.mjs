// Whose news a thread's is (S194): every case that's hidden, and every one
// that must still show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FAILED_BUSY_MS, FAILED_MS, givenToParents, joined, OriginsToAsk, readOrigins, shownThreads, TurnsBegan } from '../src/nebula/toParent.ts';

const NOW = 1_798_000_000_000;
const MIN = 60_000;
const t = (id, over = {}) => ({
  id,
  name: id,
  worktree_id: 'w1',
  status: 'finished',
  archived: false,
  unseen: true,
  status_changed_at: NOW - 5 * MIN,
  recent_prompts: [{ text: 'Build the cart', submitted_at: NOW - 60 * MIN }],
  ...over,
});
const lead = (over = {}) => t('lead', { status_changed_at: NOW - 30 * MIN, ...over });
const kid = (over = {}) => t('kid', over);
const from = (over = {}) => ({ kid: { by: 'lead', app: false, wrote: false, ...over } });
const trees = { w1: { is_main: false }, main: { is_main: true } };
const run = (threads, f = {}) => givenToParents(threads, { worktrees: trees, origins: from(), now: NOW, ...f });
const gave = (threads, f) => Object.fromEntries(run(threads, f).given);
const then = (...texts) => ({ recent_prompts: ['Build the cart', ...texts].map((text, i) => ({ text, submitted_at: NOW - (60 - i) * MIN })) });
const QUESTION = '<pasted_content id="85ab"> [question from session "Lead shop"] Is it done?';

test('what a thread or a lead started finishes with goes to it, at work or not', () => {
  assert.deepEqual(gave([lead(), kid()]), { kid: 'work' });
  assert.deepEqual(gave([lead({ status: 'running' }), kid()]), { kid: 'work' });
  assert.deepEqual(gave([lead(), kid({ recent_prompts: [{ text: 'Review PR #12', submitted_at: 1 }] })]), { kid: 'review' });
  // By the Mac app's own record, where the machine doesn't say.
  assert.deepEqual(gave([lead(), kid()], { origins: {}, record: () => ({ by: 'lead', yours: false }) }), { kid: 'work' });
  // What other agents and the app send it since leaves it theirs.
  assert.deepEqual(gave([lead(), kid(then(QUESTION, '[observatory] CI failed #3'))], { origins: {}, record: (id) => (id === 'kid' ? { by: 'lead', yours: false } : null) }), { kid: 'work' });
});

test('only you can act: a prompt always shows, and a question in its reply', () => {
  assert.deepEqual(gave([lead(), kid({ status: 'needs_feedback' })]), {});
  assert.deepEqual(gave([lead(), kid()], { asks: (id) => id === 'kid' }), {});
  // A review's questions are for the work it's of.
  const rev = kid({ recent_prompts: [{ text: 'Review PR #12', submitted_at: 1 }] });
  assert.deepEqual(gave([lead(), rev], { asks: () => true }), { kid: 'review' });
  assert.deepEqual(gave([lead(), { ...rev, status: 'needs_feedback' }], { asks: () => true }), {});
});

test("a failure is its parent's until it has had time to pick it up", () => {
  const dead = (ago) => kid({ status: 'terminated', status_changed_at: NOW - ago });
  const told = (text, ago, over) => lead({ recent_prompts: [{ text, submitted_at: NOW - ago }], status_changed_at: NOW - ago, ...over });
  assert.deepEqual(run([lead(), dead(5 * MIN)]), { given: new Map([['kid', 'work']]), next: NOW + 5 * MIN });
  assert.deepEqual(gave([lead(), dead(FAILED_MS)]), {});
  // Told of it since, as the app tells a lead: picked up, for good.
  assert.deepEqual(run([told('[observatory] stopped: Kid on cart', FAILED_MS - 1), dead(FAILED_MS)]), { given: new Map([['kid', 'work']]), next: null });
  // Remembered, once that's gone from the ten prompts nebula keeps.
  const since = (told) => ({ origins: { ...from(), lead: { by: null, app: false, wrote: false, told } } });
  assert.deepEqual(gave([lead(), dead(FAILED_MS)], since(NOW - FAILED_MS + 1)), { kid: 'work' });
  assert.deepEqual(gave([lead(), dead(FAILED_MS)], since(NOW - FAILED_MS - 1)), {});
  // What it was told before, your message, a question or a check-in doesn't say so.
  assert.deepEqual(gave([told('[observatory] finished: Other', FAILED_MS + 1), dead(FAILED_MS)]), {});
  for (const text of ['and the footer?', QUESTION, 'Automatic check-in from Observatory: a card, please.']) assert.deepEqual(gave([told(text, MIN), dead(FAILED_MS)]), {}, text);
  // Nor does its turn ending just after, or one begun since.
  assert.deepEqual(gave([lead({ status_changed_at: NOW - FAILED_MS + 1000 }), dead(FAILED_MS)]), {});
  assert.deepEqual(gave([lead({ status: 'running', status_changed_at: NOW - MIN }), dead(FAILED_MS)]), {});
  // At work since before it, it may not have seen it: longer, not for ever.
  assert.deepEqual(gave([lead({ status: 'running' }), dead(FAILED_MS)]), { kid: 'work' });
  assert.deepEqual(gave([lead({ status: 'running', status_changed_at: NOW - 3 * FAILED_BUSY_MS }), dead(FAILED_BUSY_MS)]), {});
});

test('one stopped at its prompt mid-turn failed when that was seen, not when its turn began', () => {
  // Its lead ended its own turn a minute after starting it, 40 minutes ago.
  const quiet = kid({ status_changed_at: NOW - 41 * MIN });
  const parent = lead({ status_changed_at: NOW - 40 * MIN });
  const at = (seen) => run([parent, quiet], { stalled: (id) => (id === 'kid' ? seen : undefined) });
  assert.deepEqual(at(NOW - MIN), { given: new Map([['kid', 'work']]), next: NOW - MIN + FAILED_MS });
  assert.deepEqual(at(NOW - FAILED_MS), { given: new Map(), next: null });
  assert.deepEqual(gave([parent, quiet]), { kid: 'work' });
});

test('with its parent gone, archived or stopped, it shows', () => {
  assert.deepEqual(gave([kid()]), {});
  assert.deepEqual(gave([lead({ archived: true }), kid()]), {});
  assert.deepEqual(gave([lead({ status: 'terminated', status_changed_at: NOW - MIN }), kid()]).kid, undefined);
});

test('one you started, wrote to or flagged shows as before', () => {
  assert.deepEqual(gave([lead(), kid()], { origins: from({ by: null, app: true }) }), {});
  assert.deepEqual(gave([lead(), kid()], { origins: from({ wrote: true }) }), {});
  assert.deepEqual(gave([lead(), kid()], { record: () => ({ by: 'lead', yours: true }) }), {});
  assert.deepEqual(gave([lead(), kid(then('make it blue'))], { origins: {}, record: () => ({ by: 'lead', yours: false }) }), {});
  // Nothing says who started it.
  assert.deepEqual(gave([lead(), kid()], { origins: {} }), {});
});

test('a review nobody is on record for goes to the work beside it', () => {
  const REV = { recent_prompts: [{ text: 'Review PR #12', submitted_at: NOW - 40 * MIN }] };
  const build = t('build', { status_changed_at: NOW - 30 * MIN });
  const said = { origins: {}, record: () => null };
  assert.deepEqual(gave([build, kid(REV)], said), { kid: 'review' });
  // From an app, or on a machine that can't say, it could be yours.
  assert.deepEqual(gave([build, kid(REV)], { ...said, origins: { kid: { by: null, app: true, wrote: false } } }), {});
  assert.deepEqual(gave([build, kid(REV)], { origins: {} }), {});
  for (const over of [{ worktree_id: 'main' }, { archived: true }, { status: 'terminated' }, { recent_prompts: [{ text: 'Fix it', submitted_at: NOW - 20 * MIN }] }])
    assert.deepEqual(gave([{ ...build, ...over }, kid({ ...REV, ...(over.worktree_id ? over : {}) })], said), {}, JSON.stringify(over));
});

test('your thread answering another agent isn\'t news, if you were up to date with it', () => {
  const mine = (over) => t('mine', over);
  const asked = (texts) => mine({ recent_prompts: [{ text: 'Build the cart', submitted_at: NOW - 60 * MIN }, ...texts.map((text) => ({ text, submitted_at: NOW - 10 * MIN }))] });
  const f = { origins: {}, began: () => NOW - 10 * MIN };
  assert.deepEqual(gave([asked([QUESTION])], f), { mine: 'answer' });
  assert.deepEqual(gave([asked(['Automatic check-in from Observatory: a card, please.'])], f), { mine: 'answer' });
  // It hadn't been read, or that isn't known.
  assert.deepEqual(gave([asked([QUESTION])], { origins: {} }), {});
  // Your message set it going too, a question came while it did your work, or it asks you something.
  assert.deepEqual(gave([asked([QUESTION, 'and blue'])], f), {});
  assert.deepEqual(gave([asked(['make it blue', QUESTION])], f), {});
  assert.deepEqual(gave([asked([QUESTION])], { ...f, asks: () => true }), {});
  assert.deepEqual(gave([asked([QUESTION])].map((a) => ({ ...a, status: 'terminated' })), f), {});
});

test('a turn is known to have found its thread read', () => {
  const turns = new TurnsBegan();
  const at = (status, status_changed_at, unseen) => ({ id: 'a', status, status_changed_at, unseen });
  const look = (a, given = new Map()) => (turns.look([a], given), turns.read.get('a'));
  assert.equal(look(at('running', 1, false)), undefined);
  assert.equal(look(at('finished', 2, true)), undefined);
  // Asked while you hadn't read it.
  assert.equal(look(at('running', 3, false)), undefined);
  look(at('finished', 4, true));
  look(at('finished', 4, false));
  assert.equal(look(at('running', 5, false)), 5);
  // Unread only because of the answer before: you're still up to date.
  look(at('finished', 6, true));
  assert.equal(look(at('running', 7, false), new Map([['a', 'answer']])), 7);
});

test('what machines say of who started what, read and joined', () => {
  assert.deepEqual(readOrigins('nope'), {});
  assert.deepEqual(readOrigins({ a: { by: 3, app: true }, b: null }), { a: { by: null, app: true, wrote: false } });
  const pc = { a: { by: null, app: true, wrote: true } };
  assert.deepEqual(joined([pc, { a: { by: 'lead', app: false, wrote: false } }]), { a: { by: 'lead', app: true, wrote: true, told: 0 } });
  assert.equal(readOrigins({ a: { told: 5 } }).a.told, 5);
  // Each thread is asked about again once it moves.
  const ask = new OriginsToAsk();
  assert.deepEqual(ask.due([kid()]), [{ id: 'kid', prompts: [[NOW - 60 * MIN, 'Build the cart']] }]);
  assert.deepEqual(ask.due([kid()]), []);
  assert.equal(ask.due([kid({ status_changed_at: NOW })]).length, 1);
});

test('lists show it as read', () => {
  const agents = { a: { id: 'a', unseen: true }, b: { id: 'b', unseen: true } };
  assert.deepEqual(shownThreads(agents, new Map([['a', 'work']])), { a: { id: 'a', unseen: false }, b: agents.b });
  assert.equal(shownThreads(agents, new Map()), agents);
});
