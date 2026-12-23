// The check before "done" for a thread on another machine (reviewRunner.ts,
// reviewBook.ts): its checks and reviewer run on that machine, asked for by
// an app or by that machine's server with every app closed, and one finished
// turn is checked once whichever of them saw it end. Played through the app's
// own runners (support/leadApp.mjs); the thread's machine is a stand-in that
// keeps the thread's record and refuses what review.rs refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pcServe, settled, start } from './support/leadApp.mjs';

const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const fixer = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, recent_prompts: [{ text: 'Fix the cart total', submitted_at: 40 }], ...over } });
const GIT = { branch: 'fix', head: 'h1', upstream: null, upstreamGone: false, ahead: 0, behind: 0, staged: 0, unstaged: 1, untracked: 0, conflicted: 0, insertions: 1, deletions: 0, baseAhead: 0, lastCommit: null };
const PASS = '{"pass":true,"failures":[]}';
const FAIL = '{"pass":false,"failures":["the total is still wrong"]}';
const FIXING = 'A read-only review of your changes found';

/** The thread's machine: its checkout, its record of the check, and the two
 *  commands that run something there, with what ran and for which copy. */
function machine() {
  const pc = { disk: new Map(), state: 'h1|fix|01| M cart.ts', reply: PASS, checks: [], reviews: [], stuck: 0, failed: 0, slow: null, refused: [], onReview: null, onUnsent: null };
  const mine = (a) => {
    const d = pc.disk.get(a.agent)?.record?.doing;
    return !!d && d.copy === a.claim && Math.abs(Date.now() - d.at) < 60_000;
  };
  const may = (cmd, a) => {
    const why = !a.on && !a.careful ? 'The check before done is off' : !mine(a) ? "Another copy of Observatory has this thread's check, or none took it" : null;
    if (why) pc.refused.push(cmd);
    if (why) throw new Error(why);
  };
  /** As `who` reaches it; `own` is that machine's own settings file. */
  pc.as = (who, own) => (cmd, a) => {
    if (cmd === 'read_desktop_prefs') return own;
    if (cmd === 'review_record_read') return { ...structuredClone(pc.disk.get(a.agent) ?? { rev: 0, record: null }), now: Date.now() };
    if (cmd === 'review_record_write') {
      if (pc.failWrite === who) throw new Error(`timed out ${++pc.failed}`);
      if ((pc.disk.get(a.agent)?.rev ?? 0) !== a.rev) return false;
      pc.disk.set(a.agent, { rev: Math.max(Date.now(), a.rev + 1), record: structuredClone(a.record) });
      if (a.record.unsent) pc.onUnsent?.();
      return true;
    }
    if (cmd === 'review_records') return { now: Date.now(), records: [...pc.disk].filter(([, x]) => x.rev > a.since).map(([agent, x]) => ({ agent, ...structuredClone(x) })) };
    if (cmd === 'review_state') return pc.state;
    if (cmd === 'git_status' && a.path !== '/r') return GIT;
    if (cmd === 'run_checks') {
      may(cmd, a);
      pc.checks.push(`${who}: ${a.checks.join(' && ')}`);
      return a.checks.map((command) => ({ command, code: 0, output: 'ok' }));
    }
    if (cmd === 'review_task') {
      may(cmd, a);
      pc.reviews.push(`${who}: ${a.command || 'the default'}`);
      pc.onReview?.();
      // A reviewer that never comes back, for the copy that dies meanwhile.
      if (pc.stuck-- > 0) return new Promise(() => {});
      // Or one that takes its time.
      const wait = pc.slow;
      pc.slow = null;
      return wait ? wait.then(() => pc.reply) : pc.reply;
    }
    return undefined;
  };
  pc.record = () => pc.disk.get('a1')?.record;
  return pc;
}

/** An app with the check on and the project's checks saved, and the thread's
 *  machine's server beside it, told of both. */
async function both({ prefs = { reviewOn: true }, card = { checks: ['npm test'] }, serve = pcServe(), own = undefined, pc = machine() } = {}) {
  const mac = await start({ serve, review: true, machine: pc.as('mac'), worktrees: FIX, agents: fixer(), state: { prefs } });
  mac.m.saveCard('p', { ...mac.m.allCards().p, ...card });
  await mac.m.tellHands();
  const hand = await start({ beside: mac, hand: true, review: true, machine: pc.as('pc', own), storage: new Map(), worktrees: FIX, agents: fixer() });
  return { pc, serve, mac, hand };
}
/** The thread's turn ends, as each of these copies sees it. */
const ends = async (...copies) => {
  const at = Date.now();
  for (const c of copies) c.put('a1', { status: 'finished', status_changed_at: at });
  await settled();
};
/** Past the wait after a turn ends (a server's is longer: an open app goes
 *  first), then past a look at what the others found. */
const looks = async (copy) => {
  await copy.later(31_000);
  await copy.later(16_000);
};
const state = (copy) => copy.m.loadReviews().a1?.state;
const typed = (...copies) => copies.flatMap((x) => [...x.went('send_input').map((a) => a.data), ...Object.values(x.m.getState().queue).flatMap((q) => q.map((i) => i.text))]).join('\n');
const count = (text, part) => text.split(part).length - 1;

test("a thread's turn that the app and its machine's server both saw end is checked once, there, by the app that's open, and both show what was found", async () => {
  const { pc, mac, hand } = await both();
  await ends(hand, mac);
  await looks(hand);
  await looks(mac);
  assert.deepEqual([pc.checks, pc.reviews], [['mac: npm test'], ['mac: the default']]);
  assert.deepEqual([state(hand), state(mac)], ['passed', 'passed']);
  assert.equal(pc.record().doing, undefined);
  assert.deepEqual(pc.refused, []);
});

test('while one copy is checking a thread, another starts nothing and shows it as being checked', async () => {
  const { pc, mac, hand } = await both();
  pc.stuck = 1;
  await ends(hand, mac);
  await hand.later(31_000);
  assert.deepEqual([pc.checks, pc.reviews], [['mac: npm test'], ['mac: the default']]);
  assert.equal(hand.m.useReviews().checking.has('a1'), true);
  assert.equal(state(hand), undefined);
});

test("a server switched off halfway through a check says it still has one under way, so it's let finish", async () => {
  const { pc, serve, mac, hand } = await both();
  mac.dies();
  pc.stuck = 1;
  await ends(hand);
  await hand.later(31_000);
  assert.deepEqual(pc.reviews, ['pc: the default']);
  serve.on = false;
  await hand.later(6_000);
  assert.equal(serve.beat.left, 1);
});

test("an app with no checks for the project on its own card leaves the turn to the copies that have them", async () => {
  const { pc, mac, hand } = await both();
  const dev = await start({ beside: mac, review: true, machine: pc.as('dev'), worktrees: FIX, agents: fixer(), state: { prefs: { reviewOn: true } } });
  hand.dies();
  const at = Date.now();
  dev.put('a1', { status: 'finished', status_changed_at: at });
  await dev.later(11_000);
  assert.equal(pc.record(), undefined);
  mac.put('a1', { status: 'finished', status_changed_at: at });
  await looks(mac);
  assert.deepEqual([pc.checks, state(mac)], [['mac: npm test'], 'passed']);
});

test("a turn the open app found waiting on you isn't checked by the server either", async () => {
  const { pc, mac, hand } = await both();
  mac.m.setState({ limits: { a1: { message: 'limit reached', since: 1, seenAt: 1 } } });
  await ends(hand, mac);
  await looks(hand);
  await looks(mac);
  assert.deepEqual([pc.checks, pc.reviews, typeof pc.record().settled, pc.record().rec], [[], [], 'number', undefined]);
});

test('a message of yours that comes to wait in an app while the server checks goes before its follow-up, which is not typed', async () => {
  const { pc, serve, mac, hand } = await both();
  mac.dies();
  pc.reply = FAIL;
  pc.onReview = () => void (serve.holds = [{ agent: 'a1', why: 'queued' }]);
  await ends(hand);
  await looks(hand);
  assert.deepEqual([pc.reviews, count(typed(hand), FIXING)], [['pc: the default'], 0]);
  assert.match(hand.m.loadReviews().a1.error, /a message of yours waits for the thread/);
});

test('a server that dies after finding a fail and before telling the thread: the app that takes over tells it, once, and counts one fail', async () => {
  const { pc, mac, hand } = await both();
  pc.reply = FAIL;
  pc.onUnsent = () => hand.dies();
  const at = Date.now();
  hand.put('a1', { status: 'finished', status_changed_at: at });
  await hand.later(31_000);
  assert.deepEqual([pc.reviews, pc.record().unsent, count(typed(hand, mac), FIXING)], [['pc: the default'], true, 0]);
  mac.put('a1', { status: 'finished', status_changed_at: at });
  await mac.later(11_000);
  await mac.later(61_000);
  await mac.later(16_000);
  await mac.later(5_000);
  assert.deepEqual([pc.reviews, count(typed(hand, mac), FIXING)], [['pc: the default'], 1]);
  assert.deepEqual([pc.record().rec.fails, pc.record().unsent, pc.record().doing], [1, undefined, undefined]);
});

test('a server that dies after finding a fail, and the checkout changes before an app takes over: checked afresh, and the fail nobody heard of is not counted', async () => {
  const { pc, mac, hand } = await both();
  pc.reply = FAIL;
  pc.onUnsent = () => hand.dies();
  const at = Date.now();
  hand.put('a1', { status: 'finished', status_changed_at: at });
  await hand.later(31_000);
  pc.onUnsent = null;
  pc.state = 'h1|fix|02| M cart.ts';
  mac.put('a1', { status: 'finished', status_changed_at: at });
  await mac.later(11_000);
  await mac.later(61_000);
  await mac.later(16_000);
  await mac.later(5_000);
  assert.deepEqual([pc.reviews, count(typed(hand, mac), FIXING)], [['pc: the default', 'mac: the default'], 1]);
  assert.deepEqual([pc.record().rec.fails, pc.record().unsent, pc.record().doing], [1, undefined, undefined]);
});

test('the server still checks a thread a draft of yours waits for in an app, and types no follow-up into it', async () => {
  const { pc, serve, mac, hand } = await both();
  serve.holds = [{ agent: 'a1', why: 'draft' }];
  mac.dies();
  pc.reply = FAIL;
  await ends(hand);
  await looks(hand);
  assert.deepEqual([pc.checks, pc.reviews, count(typed(hand), FIXING)], [['pc: npm test'], ['pc: the default'], 0]);
  assert.match(pc.record().rec.error, /a message of yours waits for the thread/);
});

test("turns that end under one time from nebula (it missed an end) are each checked", async () => {
  const { pc, mac, hand } = await both();
  hand.dies();
  const at = Date.now();
  mac.put('a1', { status: 'finished', status_changed_at: at });
  await looks(mac);
  assert.deepEqual(pc.reviews, ['mac: the default']);
  // The thread runs again and ends, and nebula's time for it hasn't moved.
  mac.put('a1', { status: 'running', recent_prompts: [...fixer().a1.recent_prompts, { text: 'And round it', submitted_at: Date.now() }] });
  await mac.later(2_000);
  pc.state = 'h1|fix|02| M cart.ts';
  mac.put('a1', { status: 'finished' });
  await looks(mac);
  assert.deepEqual(pc.reviews, ['mac: the default', 'mac: the default']);
});

test('with every app closed, the server checks by the card and the reviewer the app told it, and an app opened later shows the result', async () => {
  const { pc, serve, mac, hand } = await both({ prefs: { reviewOn: true, reviewCommand: 'codex exec --sandbox read-only' }, card: { checks: ['npm test', 'npm run lint'] } });
  mac.dies();
  await ends(hand);
  await looks(hand);
  assert.deepEqual([pc.checks, pc.reviews], [['pc: npm test && npm run lint'], ['pc: codex exec --sandbox read-only']]);
  const later = await start({ beside: hand, serve, review: true, machine: pc.as('mac'), worktrees: FIX, agents: fixer({ status: 'finished' }) });
  await looks(later);
  assert.equal(state(later), 'passed');
  assert.equal(pc.checks.length, 1);
});

test("with the server switched off for that machine, it starts nothing and the app checks the thread there", async () => {
  const { pc, mac, hand } = await both({ serve: pcServe({ on: false }) });
  await ends(hand, mac);
  await looks(hand);
  await looks(mac);
  assert.deepEqual([pc.checks, pc.reviews], [['mac: npm test'], ['mac: the default']]);
  assert.equal(state(mac), 'passed');
});

test("Check before done off in your app is off on the thread's machine too, whatever its own file says", async () => {
  const { pc, mac, hand } = await both({ prefs: {}, own: { reviewOn: true } });
  await ends(hand, mac);
  await looks(hand);
  await looks(mac);
  assert.deepEqual([pc.checks, pc.reviews, pc.refused, pc.record()], [[], [], [], undefined]);
});

test("an app from before it said whether the check is on doesn't turn it on: the server's own file isn't taken for your word", async () => {
  const serve = pcServe();
  const { pc, mac, hand } = await both({ prefs: {}, own: { reviewOn: true }, serve });
  mac.dies();
  // As an older app's note has it: no word of the check at all.
  for (const n of serve.notes.values()) for (const k of ['reviewOn', 'reviewCommand']) (delete n.prefs?.[k], delete n.prefsAt?.[k]);
  await hand.later(16_000);
  await ends(hand);
  await looks(hand);
  await looks(hand);
  assert.deepEqual([pc.checks, pc.reviews, pc.record()], [[], [], undefined]);
});

test("a check whose record can't be written on the thread's machine isn't run, and the row says why until one can: an older pass isn't taken for it, and the next turn is tried again", async () => {
  const pc = machine();
  let full = false;
  const disk = (cmd, a) => {
    if (full && cmd === 'review_record_write') throw new Error('No space left on device');
    return pc.as('mac')(cmd, a);
  };
  const mac = await start({ review: true, machine: disk, worktrees: FIX, agents: fixer(), state: { prefs: { reviewOn: true } } });
  mac.m.saveCard('p', { ...mac.m.allCards().p, checks: ['npm test'] });
  await ends(mac);
  await looks(mac);
  assert.deepEqual([pc.checks.length, state(mac)], [1, 'passed']);
  // Its next turn changes more, and the disk is full.
  full = true;
  pc.state = 'h1|fix|01| M cart.ts| M total.ts';
  mac.put('a1', { status: 'running', status_changed_at: Date.now(), recent_prompts: [...fixer().a1.recent_prompts, { text: 'And the tax', submitted_at: Date.now() }] });
  await settled();
  await ends(mac);
  await looks(mac);
  await mac.later(600_000);
  assert.equal(pc.checks.length, 1);
  const row = mac.m.shownReviews().a1;
  assert.equal(row.state, 'error');
  // On its Dispatch row and in the queue.
  assert.equal(mac.m.useReviews().records.a1.state, 'error');
  assert.match(mac.m.queueOf(mac.m.getState()).rows.find((q) => q.id === 'a1')?.need ?? '', /Couldn't check: its record/);
  assert.match(row.error, /couldn't be written: No space left on device/);
  // Nothing is kept of it: the result is still the older pass, for the older state.
  assert.equal(state(mac), 'passed');
  // The disk has room again: the same state is checked at the thread's next turn.
  full = false;
  mac.put('a1', { status: 'running', status_changed_at: Date.now(), recent_prompts: [...mac.m.getState().agents.a1.recent_prompts, { text: 'Go on', submitted_at: Date.now() }] });
  await settled();
  await ends(mac);
  await looks(mac);
  assert.equal(pc.checks.length, 2);
  assert.equal(mac.m.shownReviews().a1.state, 'passed');
});

test("a check the app couldn't start, which the thread's machine's server then ran, shows what the server found", async () => {
  const pc = machine();
  const { mac, hand } = await both({ pc });
  await ends(hand, mac);
  // The app's one try at noting it times out.
  pc.failWrite = 'mac';
  await mac.later(31_000);
  pc.failWrite = null;
  await looks(hand);
  await looks(hand);
  await looks(mac);
  // The app tried once and couldn't; the server, which saw the turn end too, did.
  assert.deepEqual([pc.failed, pc.checks], [1, ['pc: npm test']]);
  assert.deepEqual([state(mac), mac.m.shownReviews().a1.state], ['passed', 'passed']);
});

test("a second check that couldn't be started isn't shown as the first one's fail still being fixed", async () => {
  const pc = machine();
  let full = false;
  const disk = (cmd, a) => {
    if (full && cmd === 'review_record_write') throw new Error('No space left on device');
    return pc.as('mac')(cmd, a);
  };
  const mac = await start({ review: true, machine: disk, worktrees: FIX, agents: fixer(), state: { prefs: { reviewOn: true } } });
  mac.m.saveCard('p', { ...mac.m.allCards().p, checks: ['npm test'] });
  pc.reply = FAIL;
  await ends(mac);
  await looks(mac);
  assert.deepEqual([state(mac), count(typed(mac), FIXING)], ['failed', 1]);
  // Its turn after the follow-up changes nothing, and can't be noted.
  full = true;
  mac.put('a1', { status: 'running', status_changed_at: Date.now(), recent_prompts: [...fixer().a1.recent_prompts, { text: mac.m.loadReviews().a1.sent, submitted_at: Date.now() }] });
  await settled();
  await ends(mac);
  await looks(mac);
  assert.equal(pc.reviews.length, 1);
  assert.match(mac.m.shownReviews().a1.error ?? '', /couldn't be written/);
});

test('the server runs only the checks saved on the card: none are drafted from the checkout with nobody there', async () => {
  const { pc, mac, hand } = await both({ card: {} });
  mac.dies();
  await ends(hand);
  await looks(hand);
  assert.deepEqual([pc.checks, pc.reviews, hand.went('read_card_sources')], [[], [], []]);
});

test("the server checks nothing in a project the apps didn't tell it of, even for a thread marked Careful", async () => {
  const pc = machine();
  const other = { worktrees: { ...FIX, w2: { id: 'w2', project_id: 'q', path: '/q', branch: 'main', is_main: true } }, agents: { ...fixer(), a2: { ...fixer().a1, id: 'a2', worktree_id: 'w2', session_id: 's2' } }, state: { projects: { p: { id: 'p', name: 'shop', repo_path: '/r' }, q: { id: 'q', name: 'notes', repo_path: '/q' } } } };
  const mac = await start({ serve: pcServe(), review: true, machine: pc.as('mac'), ...other, state: { ...other.state, prefs: { careLevels: { a1: 'careful', a2: 'careful' } } } });
  mac.m.saveCard('p', { ...mac.m.allCards().p, checks: [] });
  await mac.m.tellHands();
  const hand = await start({ beside: mac, hand: true, review: true, machine: pc.as('pc'), storage: new Map(), ...other });
  mac.dies();
  const at = Date.now();
  for (const id of ['a1', 'a2']) hand.put(id, { status: 'finished', status_changed_at: at });
  await looks(hand);
  // The one in its lead's project is read by the reviewer, its card saying there's nothing to run; the other is left alone.
  assert.deepEqual([pc.checks, pc.reviews, [...pc.disk.keys()]], [['pc: '], ['pc: the default'], ['a1']]);
});

test('a server that stops halfway through a check: an app that saw the turn end takes it over after a minute, once, and the server started again runs nothing', async () => {
  const { pc, mac, hand } = await both();
  pc.stuck = 1;
  // The app sees the end late (its machine was out of reach a while), so the server has it first.
  const at = Date.now();
  hand.put('a1', { status: 'finished', status_changed_at: at });
  await hand.later(31_000);
  assert.deepEqual(pc.reviews, ['pc: the default']);
  mac.put('a1', { status: 'finished', status_changed_at: at });
  await mac.later(11_000);
  hand.dies();
  await mac.later(30_000);
  assert.equal(pc.reviews.length, 1, 'taken over while the server may still be at it');
  await mac.later(45_000);
  await mac.later(16_000);
  assert.deepEqual(pc.reviews, ['pc: the default', 'mac: the default']);
  assert.equal(state(mac), 'passed');
  assert.equal(mac.m.useReviews().checking.has('a1'), false);
  const again = await start({ beside: mac, hand: true, review: true, machine: pc.as('pc'), storage: hand.storage, worktrees: FIX, agents: fixer({ status: 'finished' }) });
  await looks(again);
  await again.later(61_000);
  assert.equal(pc.reviews.length, 2);
  assert.deepEqual(pc.refused, []);
});

test("an app cut off from the thread's machine mid-check: the server takes the thread, and what the app finds late is neither sent nor shown", async () => {
  const { pc, mac, hand } = await both();
  pc.reply = FAIL;
  let back;
  pc.slow = new Promise((r) => (back = r));
  await ends(mac, hand);
  await mac.later(11_000);
  assert.deepEqual(pc.reviews, ['mac: the default']);
  // The app can't say it's still at it (its timer never runs here), so a minute on it counts as gone.
  await hand.later(61_000);
  await hand.later(16_000);
  assert.deepEqual(pc.reviews, ['mac: the default', 'pc: the default']);
  assert.equal(count(typed(hand, mac), FIXING), 1);
  // The app looks at the records while its own check is still out.
  await mac.later(16_000);
  back();
  await settled();
  await mac.later(16_000);
  assert.equal(count(typed(hand, mac), FIXING), 1);
  assert.deepEqual(mac.m.loadReviews().a1, hand.m.loadReviews().a1);
  assert.deepEqual([mac.m.loadReviews().a1.fails, mac.m.loadReviews().a1.error], [1, undefined]);
});

test('a fail goes back to the thread once, and its next fail is the second whichever copy saw the first', async () => {
  const { pc, mac, hand } = await both();
  pc.reply = FAIL;
  const at = Date.now();
  hand.put('a1', { status: 'finished', status_changed_at: at });
  await looks(hand);
  mac.put('a1', { status: 'finished', status_changed_at: at });
  await looks(mac);
  assert.deepEqual([pc.reviews, pc.record().unsent], [['pc: the default'], undefined]);
  assert.equal(count(typed(hand, mac), FIXING), 1);
  assert.deepEqual([mac.m.loadReviews().a1.state, mac.m.loadReviews().a1.fails], ['failed', 1]);
  // Its fix changes the checkout and fails again, with the server gone.
  hand.dies();
  const sent = { text: mac.m.loadReviews().a1.sent, submitted_at: Date.now() };
  mac.put('a1', { status: 'running', status_changed_at: Date.now(), recent_prompts: [...fixer().a1.recent_prompts, sent] });
  await mac.later(2_000);
  pc.state = 'h1|fix|02| M cart.ts';
  await ends(mac);
  await looks(mac);
  assert.deepEqual(pc.reviews, ['pc: the default', 'mac: the default']);
  assert.deepEqual([mac.m.loadReviews().a1.state, mac.m.loadReviews().a1.fails], ['failed', 2]);
  assert.equal(count(typed(hand, mac), FIXING), 1);
});
