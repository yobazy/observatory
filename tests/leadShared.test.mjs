// What limits a lead, shared by whoever acts for it (leadShared.ts), and which
// project cards a machine's serve goes by (leadHand.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { canTakeOver, claimLater, claimLaunch, EMPTY_SHARED, laterDone, laterDue, merge, parseShared, QUEUED_MS, takeOver, taskAt } from '../src/nebula/leadShared.ts';
import { handWords, leadsFrom, limitsFrom, mayAct, noteLeads, prefsFrom, stamp, times, untimed, wordsWaiting } from '../src/nebula/leadHand.ts';

const NOW = 1_800_000_000_000;
const task = (over = {}) => ({ leadId: 'L', projectId: 'p', batchId: 'b', taskId: 't', branch: 'fix', at: NOW, mod: NOW, host: 'mac', ...over });
const shared = (over = {}) => ({ ...EMPTY_SHARED, ...over });

test('merging is the same either way round, and doing it again changes nothing', () => {
  const a = shared({ tasks: [task({ agentId: 'a1', told: true })], nudges: [{ leadId: 'L', agentId: 'a1', at: NOW }], did: [{ at: NOW, line: 'x', by: 'pc' }] });
  const b = shared({ tasks: [task({ mod: NOW + 5, report: { what: 'done', at: 3 } }), task({ taskId: 't2' })], nudges: [{ leadId: 'L', agentId: 'a1', at: NOW + 1 }], did: [{ at: NOW + 1, line: 'y', by: 'Mac' }] });
  const ab = merge(a, b, NOW);
  assert.deepEqual(ab, merge(b, a, NOW));
  assert.deepEqual(merge(ab, a, NOW), ab);
  assert.deepEqual(merge(ab, b, NOW), ab);
  assert.equal(ab.nudges.length, 2);
  const t = ab.tasks.find((x) => x.taskId === 't');
  assert.deepEqual([t.agentId, t.told, t.report.what], ['a1', true, 'done']);
});

test('a later change wins, but what has happened to a task never un-happens', () => {
  const asked = task({ mod: NOW, asked: { question: 'which?', at: NOW } });
  const answered = task({ mod: NOW + 10 });
  assert.equal(merge(shared({ tasks: [answered] }), shared({ tasks: [asked] }), NOW).tasks[0].asked, undefined);
  const closed = task({ mod: NOW, closed: true, escalated: 'lost', agentId: 'a1' });
  const [t] = merge(shared({ tasks: [closed] }), shared({ tasks: [answered] }), NOW).tasks;
  assert.deepEqual([t.closed, t.escalated, t.agentId], [true, 'lost', 'a1']);
});

test('a nudge from within the hour is never dropped to make room, and a broken record is an empty one', () => {
  const many = Array.from({ length: 400 }, (_, i) => ({ leadId: 'L', agentId: `a${i}`, at: NOW - i }));
  assert.equal(merge(shared({ nudges: many }), EMPTY_SHARED, NOW).nudges.length, 400);
  const old = { leadId: 'L', agentId: 'a', at: NOW - 3 * 24 * 3_600_000 };
  assert.equal(merge(shared({ nudges: [old] }), EMPTY_SHARED, NOW).nudges.length, 0);
  for (const raw of [null, 'x', [], { tasks: 3, nudges: [null, { at: 'z' }], later: [{}] }]) assert.deepEqual(parseShared(raw), EMPTY_SHARED);
});

test("a task in another copy's line counts against the cap, until it's plain that copy won't start it", () => {
  assert.equal(taskAt(task(), NOW + 1_000).state, 'pending');
  assert.equal(taskAt(task(), NOW + QUEUED_MS + 1).state, 'failed');
  assert.deepEqual(taskAt(task({ agentId: 'a1', told: true, mod: NOW + 9 }), NOW + 10), { state: 'launched', agentId: 'a1', launchedAt: NOW + 9 });
  assert.equal(taskAt(task({ told: true }), NOW).state, 'failed');
});

test('a task waiting in another copy is taken over once, and only by a copy that asks before the other begins it', () => {
  const r = shared({ tasks: [task({ brief: 'Fix it' })] });
  // Both at once: whichever is written first, the other finds it changed.
  const begun = claimLaunch(r, 't', 'mac');
  assert.equal(takeOver(begun, 't', 'pc'), null);
  const taken = takeOver(r, 't', 'pc');
  assert.equal(claimLaunch(taken, 't', 'mac'), null);
  assert.equal(claimLaunch(taken, 't', 'pc').tasks[0].launching, true);
  // The other copy, its clock ahead, noting something without having heard.
  const late = shared({ tasks: [task({ brief: 'Fix it', mod: NOW + 60_000 })] });
  assert.equal(merge(taken, late, NOW).tasks[0].host, 'pc');
  assert.equal(merge(claimLaunch(taken, 't', 'pc'), late, NOW).tasks[0].launching, true);
  for (const over of [{ mac: true }, { told: true }, { agentId: 'a' }, { failed: 'x' }, { brief: undefined }, { host: undefined }]) assert.equal(canTakeOver(task({ brief: 'b', ...over }), 'pc'), false);
});

test('a line left for the Mac is claimed by one copy, once, and one that died with it is told of', () => {
  const later = { id: 'L|1@5|RELEASE v2', kind: 'mac', leadId: 'L', projectId: 'p', action: { kind: 'release', branch: 'v2', brief: 'b' }, n: 1, at: 5, noted: NOW };
  const r = shared({ later: [later] });
  assert.deepEqual(laterDue(r, NOW).fresh.map((x) => x.id), [later.id]);
  const one = claimLater(r, later.id, 'mac', NOW);
  assert.equal(claimLater(one, later.id, 'dev', NOW), null);
  // A copy that hasn't heard yet can't bring it back.
  const both = merge(one, r, NOW);
  assert.deepEqual([laterDue(both, NOW).fresh, laterDue(both, NOW).cut], [[], []]);
  assert.deepEqual(laterDue(both, NOW + 6 * 60_000).cut.map((x) => x.id), [later.id]);
  const done = laterDone(both, later.id, NOW);
  assert.deepEqual([laterDue(done, NOW + 6 * 60_000).cut, claimLater(merge(done, one, NOW), later.id, 'dev', NOW)], [[], null]);
});

// ---- the cards the apps send ----

const card = (level, agentId = 'L', over = {}) => ({ description: '', lead: { agentId, model: '', notes: '', level }, ...over });
const agents = { L: { archived: false }, L2: { archived: false }, old: { archived: true } };
const levels = (notes) => Object.fromEntries(Object.entries(leadsFrom(notes, agents)).map(([p, x]) => [p, x.card.lead.level]));

test('of what several apps say of a lead, the last change wins; with none known, the lower level', () => {
  const note = (client, level, at, agentId) => ({ client, at: NOW, leads: [{ projectId: 'p', at, card: card(level, agentId) }] });
  assert.deepEqual(levels([note('live', 4, 0), note('mac', 2, NOW)]), { p: 2 });
  assert.deepEqual(levels([note('live', 4, NOW), note('mac', 2, 5)]), { p: 4 });
  assert.deepEqual(levels([note('live', 4, 0), note('mac', 2, 0)]), { p: 2 });
  // One that knows only a lead that's gone says nothing of this one.
  assert.deepEqual(levels([note('live', 4, NOW, 'old'), note('mac', 2, 0)]), { p: 2 });
});

test('a lead taken off its project is off, whatever an app that missed it says', () => {
  const on = { client: 'live', at: NOW, leads: [{ projectId: 'p', at: 0, card: card(4) }] };
  const off = { client: 'mac', at: NOW, leads: [{ projectId: 'p', at: NOW, gone: 'L' }] };
  assert.deepEqual(levels([on, off]), {});
  // And a new one started since is on.
  const next = { client: 'live', at: NOW, leads: [{ projectId: 'p', at: NOW + 5, card: card(3, 'L2') }] };
  assert.deepEqual(levels([next, off]), { p: 3 });
});

test('what an app sends keeps the time each lead last changed, and says one is gone', () => {
  const first = noteLeads({ p: card(4) }, {}, NOW);
  assert.equal(first.leads[0].at, 0);
  const same = noteLeads({ p: card(4) }, first.known, NOW + 1);
  assert.equal(same.leads[0].at, 0);
  const lower = noteLeads({ p: card(2) }, same.known, NOW + 2);
  assert.equal(lower.leads[0].at, NOW + 2);
  const gone = noteLeads({ p: { description: '' } }, lower.known, NOW + 3);
  const { ats, ...said } = gone.leads[0];
  assert.deepEqual(said, { projectId: 'p', at: NOW + 3, gone: 'L', limits: { description: '' } });
  // Its limits still count for what it left waiting.
  const held = noteLeads({ p: { description: '', dailyBudget: 2 } }, gone.known, NOW + 5);
  assert.deepEqual([held.leads[0].at, held.leads[0].ats.dailyBudget], [NOW + 3, NOW + 5]);
  assert.equal(limitsFrom([{ client: 'a', at: 1, leads: lower.leads }, { client: 'b', at: 1, leads: held.leads }], 'p').dailyBudget, 2);
  assert.deepEqual(noteLeads({ p: { description: '' } }, gone.known, NOW + 9).leads, gone.leads);
});

test('words of yours waiting in an app hold the lead, for a day after that app was last heard from', () => {
  const n = [{ client: 'mac', at: NOW, leads: [], words: ['L'] }];
  assert.equal(wordsWaiting(n, 'L', NOW + 3_600_000), true);
  assert.equal(wordsWaiting(n, 'L2', NOW), false);
  assert.equal(wordsWaiting(n, 'L', NOW + 25 * 3_600_000), false);
});

test('the serve is left to act only while it is on, running and knows the lead', () => {
  const hand = { name: 'pc', on: true, running: true, leads: ['L'], since: 1, seen: NOW, why: null };
  assert.equal(mayAct(hand, 'L'), true);
  for (const [over, id] of [[{ on: false }, 'L'], [{ running: false }, 'L'], [{ leads: [] }, 'L'], [{}, 'L2']]) assert.equal(mayAct({ ...hand, ...over }, id), false);
  assert.equal(mayAct(null, 'L'), false);
});

test('the desk says who acts, and plainly when nothing can, and since when', () => {
  const hand = { name: 'pc', on: true, running: true, leads: ['L'], since: 1, seen: NOW, why: null };
  const at = (ms) => `T${ms}`;
  const say = (o) => handWords({ leadId: 'L', here: 'This Mac', machine: 'pc', reach: true, mine: false, hand, holder: null, waits: false, ...o }, NOW, at);
  assert.deepEqual(say({}), { text: "pc carries out this lead's instructions, with your Mac asleep too", trouble: false });
  assert.deepEqual(say({ hand: { ...hand, on: false }, mine: true }), { text: "This Mac carries out this lead's instructions, only while Observatory is open here", trouble: false });
  assert.match(say({ hand: { ...hand, running: false, seen: 5, why: 'Node is missing there' }, holder: { copy: 'x', at: NOW - 3_600_000 } }).text, /^Nothing is carrying out this lead's instructions since T1799996400000: Node is missing there/);
  assert.equal(say({ hand: { ...hand, running: false } }).trouble, true);
  assert.match(say({ reach: false, hand: { ...hand, seen: 7 } }).text, /^pc can't be reached since T7/);
  assert.match(say({ waits: true }).text, /a message of yours/i);
});

test('each pref is as the app that changed it last has it; never changed, the one that allows less', () => {
  const note = (at, prefs, prefsAt) => ({ client: `c${at}`, at, leads: [], prefs, prefsAt });
  assert.deepEqual(prefsFrom([note(1, { dailyBudget: 5 }, { dailyBudget: 0 }), note(2, { dailyBudget: 9, dispatchCap: 3 }, { dailyBudget: 0, dispatchCap: 0 }), note(3, {}, {})]), { dailyBudget: 5, dispatchCap: 3 });
  assert.deepEqual(prefsFrom([note(1, { dailyBudget: 5 }, { dailyBudget: 0 }), note(2, { dailyBudget: 9 }, { dailyBudget: 7 })]), { dailyBudget: 9 });
  // Taken off, on purpose.
  assert.deepEqual(prefsFrom([note(1, { dailyBudget: 5 }, { dailyBudget: 3 }), note(2, {}, { dailyBudget: 7 })]), {});
});

test('two apps that each changed something of a card: both changes hold', () => {
  const a = noteLeads({ p: card(4) }, {}, NOW);
  const b = noteLeads({ p: card(4) }, {}, NOW);
  const a2 = noteLeads({ p: card(2) }, a.known, NOW + 1);
  const b2 = noteLeads({ p: { ...card(4), dailyBudget: 3 } }, b.known, NOW + 2);
  const got = leadsFrom([{ client: 'a', at: NOW, leads: a2.leads }, { client: 'b', at: NOW, leads: b2.leads }], agents).p.card;
  assert.deepEqual([got.lead.level, got.dailyBudget], [2, 3]);
});

test('a lead started where an app has looked before counts from then; one on its first look may be old', () => {
  const later = noteLeads({ p: card(4) }, {}, NOW, {}, false);
  assert.equal(later.leads[0].at, NOW);
  assert.equal(noteLeads({ p: card(4) }, {}, NOW).leads[0].at, 0);
});

test("which telling of the desk's rules a lead has had is shared: the latest of two, and one that doesn't say had the first", () => {
  const told = (rulesAt) => ({ ...EMPTY_SHARED, rules: ['L'], ...(rulesAt === undefined ? {} : { rulesAt }) });
  assert.equal(merge(told(1), told(2), 0).rulesAt, 2);
  assert.equal(merge(told(2), told(), 0).rulesAt, 2);
  // A copy from before the tellings were counted says nothing of it, and stays that way.
  assert.equal('rulesAt' in merge(told(), told(), 0), false);
  assert.equal(parseShared({ rules: ['L'], rulesAt: 2 }).rulesAt, 2);
  assert.equal('rulesAt' in parseShared({ rules: ['L'], rulesAt: 'x' }), false);
});

test("an app updated to tell of the check before done doesn't pass its setting off as just changed, and of two with no time the off one counts", () => {
  // What it kept from before: budgets only.
  const was = stamp({ dailyBudget: 5 }, undefined, 100);
  const mine = { dailyBudget: 5, reviewOn: false, reviewCommand: '' };
  const kept = stamp(mine, untimed(was, mine, ['reviewOn', 'reviewCommand', 'careLevels']), 2000);
  assert.deepEqual(times(kept), { dailyBudget: 0, reviewOn: 0, reviewCommand: 0, careLevels: 0 });
  // Without that, its first word would be the newest there is.
  assert.equal(times(stamp(mine, was, 2000)).reviewOn, 2000);
  const main = { client: 'main', at: 1000, leads: [], prefs: { reviewOn: true, reviewCommand: 'codex exec' }, prefsAt: { reviewOn: 0, reviewCommand: 0 } };
  const other = { client: 'other', at: 2000, leads: [], prefs: mine, prefsAt: times(kept) };
  // Neither was changed since: a check some app has on is on, and the reviewer you set is the one.
  assert.deepEqual(prefsFrom([main, other]), { dailyBudget: 5, reviewOn: true, reviewCommand: 'codex exec' });
  assert.deepEqual(prefsFrom([other, main]), { dailyBudget: 5, reviewOn: true, reviewCommand: 'codex exec' });
  // Changed after that, it has its time, and wins.
  const on = stamp({ ...mine, reviewOn: true }, kept, 3000);
  assert.equal(times(on).reviewOn, 3000);
  assert.equal(prefsFrom([{ ...main, prefs: { reviewOn: false }, prefsAt: { reviewOn: 0 } }, { ...other, at: 3000, prefs: { ...mine, reviewOn: true }, prefsAt: times(on) }]).reviewOn, true);
  // Turned off since in one of them: off.
  assert.equal(prefsFrom([main, { ...other, at: 3000, prefsAt: { ...times(kept), reviewOn: 3000 } }]).reviewOn, false);
});

test("each app's care marks reach the server together, and a thread marked in two has the later one's", () => {
  const note = (client, at, careLevels, changed) => ({ client, at, leads: [], prefs: { careLevels }, prefsAt: { careLevels: changed } });
  const both = [note('main', 1000, { A: 'quick', B: 'careful' }, 500), note('dev', 2000, { C: 'careful', B: 'quick' }, 1500)];
  assert.deepEqual(prefsFrom(both).careLevels, { A: 'quick', B: 'quick', C: 'careful' });
  assert.deepEqual(prefsFrom([...both].reverse()).careLevels, { A: 'quick', B: 'quick', C: 'careful' });
  assert.equal(prefsFrom([{ client: 'x', at: 1, leads: [], prefs: { dailyBudget: 2 }, prefsAt: {} }]).careLevels, undefined);
});
