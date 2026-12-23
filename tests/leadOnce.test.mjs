// Each of a lead's action lines runs once, whichever copy of the app is open
// (leadRecord.ts): copies opened one after another, two at once, one that dies
// partway. Played through the app's own runners (support/leadApp.mjs), each
// copy with its own storage, the lead's machine and GitHub faked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEAD, settled, start, until } from './support/leadApp.mjs';

const HOUR = 3_600_000;
/** Past the time a copy that's gone still counts as there, and a look after it. */
const GONE = 56_000;

/** One GitHub for every copy: these PRs open and green, with every merge it's
 *  asked for. */
function github(...numbers) {
  const asked = [];
  const gh = (cmd, a) => {
    if (cmd === 'gh_repo_pr_merge') return asked.push(a.number) && 'squash';
    if (cmd !== 'gh_repo_pr') return null;
    const checks = { state: 'SUCCESS', contexts: { nodes: [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }] } };
    const pr = { number: a.number, url: `https://github.com/acme/shop/pull/${a.number}`, state: asked.includes(a.number) ? 'MERGED' : 'OPEN', isDraft: false, isCrossRepository: false, headRepository: { nameWithOwner: 'acme/shop' }, headRefOid: HEAD, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', isMergeQueueEnabled: false, commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: checks } }] } };
    return { nameWithOwner: 'acme/shop', pullRequest: numbers.includes(a.number) ? pr : null };
  };
  return Object.assign(gh, { asked });
}
const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const fixer = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, ...over } });
/** Storage of a copy last open a while ago: it only knows the lead's start. */
const behind = () => new Map([['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 } })]]);
/** Everything typed to the lead or to a thread, by every copy. */
const typed = (...apps) => apps.flatMap((x) => x.went('send_input').map((a) => a.data));
/** That, and what waits in a copy's own queue to be typed. */
const going = (...apps) => typed(...apps).concat(apps.flatMap((x) => (x.m.getState().queue.L ?? []).map((q) => q.text)));
const count = (texts, part) => texts.join('\n').split(part).length - 1;
/** Another copy of the app, opened once this one is gone. */
const reopen = async (app, over = {}) => {
  const { L, ...agents } = app.m.getState().agents;
  const next = await start({ storage: behind(), beside: app, worktrees: FIX, agents, ...over });
  next.put('L', { status: L.status, status_changed_at: L.status_changed_at });
  await settled();
  return next;
};

test('a copy of the app opened hours after another one acted carries none of it out again, and acts on what comes next', async () => {
  const gh = github(12, 13);
  const dev = await start({ github: gh, worktrees: FIX, agents: fixer() });
  dev.says('MERGE #12: green\nNUDGE a1: add the test\nSTART fix-cart: Fix the cart.');
  await dev.rests();
  await dev.later(1_000);
  assert.deepEqual([gh.asked, dev.did().length], [[12], 2]);
  dev.dies();
  await dev.later(3 * HOUR);
  const live = await reopen(dev, { github: gh });
  await live.later(GONE);
  // What the first did is this one's to show and to count, once each; the task
  // it never got to start is this one's now.
  const { tasks, nudges } = live.m.leadActs();
  assert.deepEqual([gh.asked, live.did(), tasks.map((t) => [t.branch, t.moves]), nudges.length], [[12], dev.did(), [['fix-cart', 1]], 1]);
  live.works();
  live.says('MERGE #13: green');
  await live.rests();
  assert.deepEqual([gh.asked, live.did().slice(2)], [[12, 13], ['[observatory] merged #13']]);
});

test('with two copies open, only one acts on a turn, even when both ask at the same moment', async () => {
  const gh = github(12);
  const one = await start({ github: gh });
  const two = await start({ beside: one, storage: behind(), github: gh });
  one.says('MERGE #12: green');
  await Promise.all([one.rests(), two.rests()]);
  await one.later(5 * GONE);
  two.m.setState({});
  await settled();
  assert.deepEqual([gh.asked, one.did(), two.did()], [[12], ['[observatory] merged #12'], ['[observatory] merged #12']]);

  // Neither holds the lead yet, and each has read the record before the other writes.
  const race = github(12);
  const a = await start({ github: race });
  a.says('MERGE #12: green');
  a.away = 'not yet';
  const b = await start({ beside: a, storage: behind(), github: race });
  b.away = 'not yet';
  await Promise.all([a.rests(), b.rests()]);
  let both;
  const met = new Promise((r) => (both = r));
  let here = 0;
  for (const x of [a, b]) {
    x.away = null;
    x.onRecord = async (cmd) => {
      if (cmd !== 'lead_record_read' || here >= 2) return;
      if (++here === 2) both();
      await met;
    };
  }
  await a.later(GONE);
  b.m.setState({});
  await until(() => race.asked.length > 0);
  await a.later(5 * GONE);
  assert.deepEqual(race.asked, [12]);
});

test('a copy that dies between claiming a turn and finishing it: the next one runs none of it and says so, and a line written again runs once', async () => {
  for (const when of ['before anything ran', 'after the merge went']) {
    const gh = github(12, 13);
    const app = await start({ github: gh });
    app.github = async (cmd, a) => {
      if (cmd !== (when === 'before anything ran' ? 'gh_repo_pr' : 'gh_repo_pr_merge')) return gh(cmd, a);
      if (cmd === 'gh_repo_pr_merge') gh(cmd, a);
      app.dies();
      return new Promise(() => {});
    };
    app.says('MERGE #12: green\nMERGE #13: green');
    await app.rests();
    const before = [...gh.asked];
    const next = await reopen(app, { github: gh });
    // While the first may still be at it, nothing is said or done.
    assert.deepEqual([gh.asked, next.did()], [before, []]);
    await next.later(GONE);
    await until(() => next.did().length > 0);
    const said = "[observatory] Observatory restarted while carrying out MERGE #12, MERGE #13: it can't tell which of them went through, so it won't run them again. Check, and write again any that still hold";
    assert.deepEqual([gh.asked, next.did()], [before, [said]], when);
    await next.later(GONE);
    assert.equal(count(typed(app, next), 'Observatory restarted'), 1);
    next.works();
    next.says('MERGE #13: green');
    await next.rests();
    await until(() => gh.asked.length > before.length);
    assert.deepEqual(gh.asked, [...before, 13], when);
  }
});

test("a claim whose answer was lost isn't carried out, and the lead hears", async () => {
  const gh = github(12);
  const app = await start({ github: gh });
  const invoke = globalThis.leadAppInvoke;
  globalThis.leadAppInvoke = async (cmd, a) => {
    const out = await invoke(cmd, a);
    if (cmd === 'lead_record_write' && a.record.doing) throw new Error('pc went away');
    return out;
  };
  app.says('MERGE #12: green');
  await app.rests();
  globalThis.leadAppInvoke = invoke;
  await app.later(GONE);
  assert.deepEqual([gh.asked, app.did().length], [[], 1]);
  assert.match(app.did()[0], /restarted while carrying out MERGE #12: it can't tell/);
});

test("a copy that was frozen while another took over does nothing more with the turn it had", async () => {
  const gh = github(12, 13);
  const app = await start({ github: gh });
  let thaw;
  app.github = async (cmd, a) => {
    if (cmd === 'gh_repo_pr_merge' && !thaw) await new Promise((r) => (thaw = r));
    return gh(cmd, a);
  };
  app.says('MERGE #12: green\nMERGE #13: green');
  await app.rests();
  await until(() => thaw);
  app.clock.ahead += 60_000; // Frozen: it says nothing meanwhile.
  const next = await reopen(app, { github: gh });
  await next.later(1_000);
  assert.match(next.did()[0], /restarted while carrying out MERGE #12, MERGE #13/);
  thaw();
  await settled();
  await until(() => app.did().length > 0);
  assert.deepEqual(gh.asked, [12]);
  assert.match(app.did().at(-1), /refused MERGE #13: Observatory lost hold of your action lines partway/);
});

test("a lead on a machine that's out of reach: its lines wait, then run once", async () => {
  const gh = github(12);
  const app = await start({ github: gh, state: { machineOf: { L: 'pc', p: 'pc', w0: 'pc' }, hubs: { pc: { loaded: true, state: 'connected' } } } });
  app.away = 'pc is unreachable';
  app.says('MERGE #12: green');
  await app.later(GONE);
  await app.rests();
  await app.later(GONE);
  assert.deepEqual([gh.asked, app.did()], [[], []]);
  app.away = null;
  await app.later(GONE);
  assert.deepEqual([gh.asked, app.did()], [[12], ['[observatory] merged #12']]);
});

test("a machine whose Observatory can't keep the record yet: nothing is carried out, the lead hears why once, and it goes once updated", async () => {
  const gh = github(12);
  const first = await start({ github: gh });
  first.dies();
  const app = await start({ github: gh, beside: first });
  app.away = 'lead_record_read is not available on the web yet.';
  await app.later(GONE);
  app.says('MERGE #12: green');
  await app.rests();
  await app.later(GONE);
  assert.deepEqual([gh.asked, count([app.toLead()], 'an older Observatory')], [[], 1]);
  app.away = null;
  await app.later(GONE);
  assert.deepEqual(gh.asked, [12]);
});

test("with no record yet, what the lead wrote before now isn't run and it's told; what it writes next is", async () => {
  const gh = github(12, 13);
  const app = await start({ github: gh, records: new Map(), storage: new Map() });
  app.says('MERGE #12: green');
  await app.rests();
  assert.deepEqual([gh.asked, app.did()], [[], ["[observatory] refused MERGE #12: Observatory can't tell whether it carried this out before; write it again if it still holds"]]);
  // A record that can't be made out is no record.
  app.records.set('L', { rev: 900, record: { acted: 'x' } });
  app.works();
  app.says('MERGE #12: green');
  await app.rests();
  await app.later(GONE);
  await until(() => app.did().length === 2);
  assert.deepEqual(gh.asked, []);
  app.time.t = Date.now() / 1_000 + 5;
  app.works();
  app.says('MERGE #13: green');
  await app.rests();
  await until(() => gh.asked.length > 0);
  assert.deepEqual(gh.asked, [13]);
});

test("a session that started over, its replies numbered from 0 again, has none of the old ones run twice and none of the new ones lost", async () => {
  const gh = github(12, 13);
  const app = await start({ github: gh });
  app.says('Looking.');
  app.says('MERGE #12: green');
  await app.rests();
  // Carried over into a new session's log, under other numbers.
  const kept = app.log.at(-1);
  app.log.splice(0, app.log.length, { ...app.log[0] }, { n: 1, kind: 'steps', text: '', at: kept.at }, { ...kept, n: 7 });
  app.put('L', { session_id: 'lead-2' });
  app.works();
  await app.rests();
  assert.deepEqual([gh.asked, app.did()], [[12], ['[observatory] merged #12']]);
  app.log.length = 0;
  app.works();
  app.says('MERGE #13: green');
  await app.rests();
  assert.deepEqual(gh.asked, [12, 13]);
});

test("replies whose times go backwards are each acted on once, and the app comes to rest", async () => {
  const gh = github(12, 13, 14);
  const app = await start({ github: gh });
  app.says('MERGE #12: green');
  app.says('MERGE #13: green');
  app.log.at(-1).at -= 50;
  await app.rests();
  await until(() => gh.asked.length >= 2);
  const { rev } = app.records.get('L');
  await app.later(1_000);
  assert.ok(app.records.get('L').rev - rev < 5, 'it goes on claiming');
  app.works();
  app.says('MERGE #14: green');
  await app.rests();
  await until(() => gh.asked.length >= 3);
  assert.deepEqual([gh.asked, app.did().join('\n').includes('refused')], [[12, 13, 14], false]);
});

test("lines held for the lead's next wake go once, whichever copy sends them, and not from what a copy kept from the night before", async () => {
  const old = '[observatory] finished: Old on old (agent a7)';
  const night = behind();
  night.set('observatory.leadDesk', JSON.stringify({ L: { desk: { now: null, questions: [] }, held: [old], did: [], told: true, sent: {} } }));
  const one = await start({ worktrees: FIX, agents: fixer(), github: github(12) });
  one.put('a1', { status: 'needs_feedback', status_changed_at: 60 });
  await until(() => one.record().held.length === 1);
  assert.match(one.record().held[0], /^\[observatory\] needs you: Fix on fix \(agent a1\)/);
  const two = await start({ beside: one, storage: night, worktrees: FIX, agents: fixer({ status: 'needs_feedback', status_changed_at: 60 }), github: github(12) });
  assert.equal(two.m.deskRecord('L').held.length, 1);
  // Both send the lead something at the same moment.
  const { L } = one.m.getState().agents;
  for (const x of [one, two]) x.put('L', { status: 'finished', status_changed_at: 70 });
  await Promise.all([one.m.sayToLead(L, 'How is it going?'), two.m.sayToLead(L, 'And the cart?')]);
  await settled();
  const all = typed(one, two);
  assert.deepEqual([count(all, 'needs you: Fix on fix'), count(all, 'Old on old'), count(all, 'How is it going?'), count(all, 'And the cart?')], [1, 0, 1, 1]);
  assert.deepEqual(one.record().held, []);
});

test("a held line whose message didn't go stays held", async () => {
  const app = await start({ worktrees: FIX, agents: fixer() });
  app.put('a1', { status: 'needs_feedback', status_changed_at: 60 });
  await until(() => app.record().held.length === 1);
  app.put('L', { status: 'finished', status_changed_at: 70 });
  app.refuse = (cmd) => cmd === 'send_input';
  await assert.rejects(app.m.sayToLead(app.m.getState().agents.L, 'How is it going?'));
  await until(() => app.record().held.length === 1);
});

test('news both copies see is told once, and what comes as one dies is told by the other', async () => {
  const pr = (checks, headOid = HEAD) => ({ w1: { kind: 'found', at: 1, branch: 'fix', pr: { number: 5, url: 'https://github.com/acme/shop/pull/5', headOid, state: 'open', checks, failing: checks === 'failing' ? ['build'] : [], failedChecks: [] } } });
  const one = await start({ worktrees: FIX, agents: fixer(), prs: pr('pending') });
  const two = await start({ beside: one, storage: behind(), worktrees: FIX, agents: fixer(), prs: pr('pending') });
  const told = () => going(one, two);
  for (const x of [one, two]) x.m.setState({ prs: pr('failing') });
  await until(() => count(told(), 'CI failed #5') > 0);
  await one.later(20_000);
  assert.equal(count(told(), 'CI failed #5'), 1);
  one.dies();
  await two.later(20_000);
  // It broke again on another commit, with nobody left to say so.
  two.m.setState({ prs: pr('pending', 'c'.repeat(40)) });
  two.m.setState({ prs: pr('failing', 'c'.repeat(40)) });
  await two.later(GONE);
  await until(() => count(told(), 'CI failed #5') > 1);
  await two.later(GONE);
  assert.equal(count(told(), 'CI failed #5'), 2);
});

test('what the lead asked you shows in the copy opened next, and your Yes goes once, whichever copy you give it in', async () => {
  const gh = github(12);
  const one = await start({ level: 3, github: gh });
  one.says('ASK merge #12: you asked for it');
  await one.rests();
  const two = await reopen(one, { level: 3, github: gh });
  const [o] = two.m.leadActs().history;
  assert.deepEqual(o.asks, [{ kind: 'ask', what: 'merge', pr: 12, why: 'you asked for it' }]);
  const yes = (x) => x.m.answerLeadAsk('L', o.n, o.asks[0], true, o.at);
  const said = await Promise.all([yes(one), yes(one), yes(two)]);
  assert.deepEqual([gh.asked, said.filter(Boolean).length], [[12], 1]);
  assert.equal(await yes(two), null);
  assert.deepEqual(gh.asked, [12]);
});

test('a lead started here is acted on from its first line', async () => {
  const gh = github(12);
  const app = await start({ github: gh, records: new Map(), storage: new Map(), daemon: (what) => (what === 'CreateAgent' ? { Agent: 'N' } : null) });
  await app.m.startProjectLead('p', { model: 'x', notes: '', level: 4 });
  const { L } = app.m.getState().agents;
  app.m.setState((s) => ({ agents: { ...s.agents, N: { ...L, id: 'N', archived: false, status: 'running' } } }));
  app.says('MERGE #12: green');
  app.put('N', { status: 'finished', status_changed_at: 300 });
  await settled();
  await app.later(1_000);
  assert.deepEqual(gh.asked, [12]);
});

// ---- answers that get lost on the way back from the lead's machine ----

const needs = (x) => x.put('a1', { status: 'needs_feedback', status_changed_at: 60 });
const rest = (x) => x.put('L', { status: 'finished', status_changed_at: 70 });
const say = (x, words) => x.m.sayToLead(x.m.getState().agents.L, words);
const NEEDS = 'needs you: Fix on fix';
/** The first write that `match`es gets there, but its answer doesn't come back. */
function lose(app, match) {
  let hit = false;
  app.onRecord = async (cmd, a) => {
    if (cmd !== 'lead_record_write' || hit || !match(a.record)) return;
    hit = true;
    app.records.set('L', { rev: a.rev + 1, record: structuredClone(a.record) });
    throw new Error('pc went away');
  };
  return () => hit;
}
const failing = (checks) => ({ w1: { kind: 'found', at: 1, branch: 'fix', pr: { number: 5, url: 'https://github.com/acme/shop/pull/5', headOid: HEAD, state: 'open', checks, failing: checks === 'failing' ? ['build'] : [], failedChecks: [] } } });

test('a held line whose taking or adding got no answer goes once, with a later message', async () => {
  for (const [match, first] of [[(r) => r.sending.length === 1, 0], [(r) => r.held.length === 1, 1]]) {
    const app = await start({ worktrees: FIX, agents: fixer() });
    const hit = lose(app, match);
    needs(app);
    await until(() => app.record().held.length === 1);
    await settled();
    rest(app);
    await say(app, 'one');
    assert.deepEqual([hit(), count(going(app), NEEDS)], [true, first]);
    await app.later(GONE);
    await say(app, 'two');
    await app.later(GONE);
    await say(app, 'three');
    assert.equal(count(going(app), NEEDS), 1);
  }
});

test("a held line another copy sent isn't added again by the one whose adding got no answer, nor after it's reopened", async () => {
  const one = await start({ worktrees: FIX, agents: fixer() });
  const two = await start({ beside: one, storage: behind(), worktrees: FIX, agents: fixer() });
  [one, two].forEach(rest);
  const hit = lose(one, (r) => r.held.length === 1);
  needs(one);
  await until(hit);
  await settled();
  await say(two, 'one');
  one.dies();
  const again = await reopen(one, { storage: new Map(one.storage), worktrees: {}, agents: {} });
  await again.later(GONE);
  await say(again, 'two');
  assert.equal(count(going(one, two, again), NEEDS), 1);
});

test('a copy that dies as it sends held lines: the lead hears that some may not have come, and none is sent again', async () => {
  const app = await start({ worktrees: FIX, agents: fixer() });
  needs(app);
  await until(() => app.record().held.length === 1);
  rest(app);
  app.refuse = (cmd) => cmd === 'send_input' && (app.dies(), false);
  void say(app, 'one');
  await until(() => app.record().sending.length === 1);
  await until(() => app.dead);
  const next = await reopen(app);
  await next.later(6 * 60_000);
  assert.deepEqual([next.record().sending, next.record().held.length], [[], 1]);
  assert.match(next.record().held[0], /^\[observatory\] Observatory quit while sending you 1 routine update, and can't tell whether you got them/);
});

test("news that couldn't be noted, or came while the lead's machine was out of reach, is told once it can be", async () => {
  const lost = await start({ worktrees: FIX, agents: fixer(), prs: failing('pending') });
  const hit = lose(lost, (r) => r.told.length === 1);
  lost.m.setState({ prs: failing('failing') });
  await until(hit);
  await lost.later(GONE);
  await lost.later(GONE);
  assert.equal(count([lost.toLead()], 'CI failed #5'), 1);

  const app = await start({ worktrees: FIX, agents: fixer(), prs: failing('pending') });
  app.away = 'pc is unreachable';
  await app.later(GONE);
  app.m.setState({ prs: failing('failing') });
  await app.later(HOUR);
  assert.equal(count([app.toLead()], 'CI failed #5'), 0);
  app.away = null;
  await app.later(GONE);
  await app.later(GONE);
  assert.equal(count([app.toLead()], 'CI failed #5'), 1);
});

test("your Yes that couldn't be noted can be given again, and one a copy died on is told to the lead", async () => {
  const gh = github(12);
  const app = await start({ level: 3, github: gh });
  app.says('ASK merge #12: you asked for it');
  await app.rests();
  await until(() => app.record().asks.length === 1);
  const [o] = app.m.leadActs().history;
  const yes = (x) => x.m.answerLeadAsk('L', o.n, o.asks[0], true, o.at);
  lose(app, (r) => r.answering.length === 1);
  await assert.rejects(yes(app), /pc went away/);
  assert.deepEqual(gh.asked, []);
  app.github = () => (app.dies(), new Promise(() => {}));
  void yes(app);
  await until(() => app.dead);
  const next = await reopen(app, { level: 3, github: gh });
  assert.equal(await yes(next), null);
  await next.later(6 * 60_000);
  assert.deepEqual([gh.asked, next.record().answering], [[], []]);
  assert.match(next.record().held.join(), /Observatory quit while acting on the user's answer to your ASK merge #12, and can't tell/);
});

test('a line that only looks like an action is refused for what is wrong with it', async () => {
  const app = await start({ worktrees: FIX, agents: fixer() });
  app.says('NUDGE a1');
  await app.rests();
  await until(() => app.did().length > 0);
  assert.equal(app.did().length, 1);
  assert.doesNotMatch(app.did()[0], /lost hold/);
  assert.match(app.did()[0], /refused NUDGE a1: /);
});

test("a copy that freezes as it looks at what the lead was told since does nothing once another has taken over", async () => {
  const app = await start({ worktrees: FIX, agents: fixer() });
  let free;
  const invoke = globalThis.leadAppInvoke;
  globalThis.leadAppInvoke = async (cmd, a) => {
    if (cmd === 'thread_transcript' && app.record().doing && !free) await new Promise((r) => (free = r));
    return invoke(cmd, a);
  };
  app.says('NUDGE a1: add the test');
  await app.rests();
  await until(() => free);
  globalThis.leadAppInvoke = invoke;
  app.clock.ahead += 60_000;
  const next = await reopen(app);
  await next.later(1_000);
  await until(() => next.did().length > 0);
  free();
  await until(() => /refused NUDGE a1: Observatory lost hold/.test(app.did().join()));
  assert.equal(count(typed(app, next).filter((t) => !t.includes('[observatory]')), 'add the test'), 0);
});

test("what was held for a lead reaches the one it's restarted as, once, when its machine is slow, out of reach or the app dies", async () => {
  for (const how of ['fine', 'slow', 'away', 'lost', 'dies']) {
    const app = await start({ worktrees: FIX, agents: fixer(), daemon: (w) => (w === 'CreateAgent' ? { Agent: 'N' } : null) });
    needs(app);
    await until(() => app.record().held.length === 1);
    await settled();
    let free;
    const answer = new Promise((r) => (free = r));
    let hit = false;
    app.onRecord = async (cmd, a) => {
      if (a.lead !== 'L') return;
      if (how === 'slow') await answer;
      if (how === 'away' || how === 'dies') throw new Error('pc is unreachable');
      if (how === 'lost' && cmd === 'lead_record_write' && !hit) {
        hit = true;
        app.records.set('L', { rev: a.rev + 1, record: structuredClone(a.record) });
        throw new Error('pc went away');
      }
    };
    await app.m.startProjectLead('p', { model: 'x', notes: '', level: 4 });
    await settled();
    await app.later(3_000);
    free();
    app.onRecord = null;
    let now = app;
    if (how === 'dies') {
      app.dies();
      now = await reopen(app, { storage: new Map(app.storage), leadId: 'N' });
    }
    const { L } = now.m.getState().agents;
    now.m.setState((s) => ({ agents: { ...s.agents, N: { ...L, id: 'N', archived: false, status: 'finished', status_changed_at: 80 } } }));
    await now.later(GONE);
    await now.later(GONE);
    assert.deepEqual([how, now.records.get('L').record.held, now.records.get('L').record.sending, now.records.get('N').record.held.length], [how, [], [], 1]);
  }
});

for (const lost of ['holder', 'other']) test(`a Yes that couldn't be noted in one copy can be given in another (${lost})`, async () => {
  const gh = github(12);
  const one = await start({ level: 3, github: gh });
  one.says('ASK merge #12: you asked for it');
  await one.rests();
  await until(() => one.record().asks.length === 1);
  const two = await start({ beside: one, storage: behind(), level: 3, github: gh });
  await two.later(GONE);
  const [o] = one.m.leadActs().history;
  const yes = (x) => x.m.answerLeadAsk('L', o.n, o.asks[0], true, o.at);
  // The copy that has the lead, or the other: `lose` fails whichever asks first.
  const [a, b] = lost === 'holder' ? [one, two] : [two, one];
  lose(a, (r) => r.answering.length === 1);
  await assert.rejects(yes(a), /pc went away/);
  await one.later(GONE);
  await two.later(GONE);
  await yes(b);
  assert.deepEqual(gh.asked, [12]);
  assert.equal(await yes(a), null);
  assert.deepEqual(gh.asked, [12]);
});

test('a lead restarted twice while its machine is away still gets what was held for the first, once', async () => {
  const names = ['N', 'M'];
  const app = await start({ worktrees: FIX, agents: fixer(), daemon: (w) => (w === 'CreateAgent' ? { Agent: names.shift() } : null) });
  needs(app);
  await until(() => app.record().held.length === 1);
  await settled();
  const list = (id) => app.m.setState((s) => ({ agents: { ...s.agents, [id]: { ...s.agents.L, id, archived: false, status: 'finished', status_changed_at: 80 } } }));
  app.away = 'pc is unreachable';
  for (const id of ['N', 'M']) {
    await app.m.startProjectLead('p', { model: 'x', notes: '', level: 4 });
    list(id);
    await app.later(3_000);
  }
  app.away = null;
  await app.later(GONE);
  await app.later(GONE);
  const held = (id) => app.records.get(id)?.record.held.length ?? 0;
  assert.deepEqual([held('L'), held('N'), held('M')], [0, 0, 1]);
  assert.equal(app.storage.get('observatory.heldMoves'), '[]');
});

test("lines a copy died sending to a lead that's then restarted: the new one hears they may be missing", async () => {
  const app = await start({ worktrees: FIX, agents: fixer(), daemon: (w) => (w === 'CreateAgent' ? { Agent: 'N' } : null) });
  const { record } = app.records.get('L');
  app.records.set('L', { rev: 9e14, record: { ...record, sending: [{ id: 's', copy: 'gone', at: Date.now(), lines: ['[observatory] needs you: Fix'] }] } });
  await app.m.startProjectLead('p', { model: 'x', notes: '', level: 4 });
  app.m.setState((s) => ({ agents: { ...s.agents, N: { ...s.agents.L, id: 'N', archived: false, status: 'finished', status_changed_at: 80 } } }));
  await app.later(GONE);
  assert.equal(app.records.get('N').record.held.length, 0);
  await app.later(6 * 60_000);
  await app.later(GONE);
  assert.match(app.records.get('N').record.held.join(), /quit while sending you 1 routine update/);
  assert.equal(app.storage.get('observatory.heldMoves'), '[]');
});

test('a move cut short by the app quitting carries the lines themselves when it opens again hours later', async () => {
  const app = await start({ worktrees: FIX, agents: fixer(), daemon: (w) => (w === 'CreateAgent' ? { Agent: 'N' } : null) });
  needs(app);
  await until(() => app.record().held.length === 1);
  await settled();
  app.onRecord = async (cmd, a) => {
    if (cmd !== 'lead_record_write' || a.lead !== 'L' || !a.record.sending.length) return;
    app.records.set('L', { rev: a.rev + 1, record: structuredClone(a.record) });
    app.dies();
    throw new Error('quit');
  };
  void app.m.startProjectLead('p', { model: 'x', notes: '', level: 4 });
  await until(() => app.dead);
  app.clock.ahead += HOUR;
  const next = await reopen(app, { storage: new Map(app.storage), leadId: 'N' });
  next.m.setState((s) => ({ agents: { ...s.agents, N: { ...s.agents.L, id: 'N', archived: false, status: 'finished', status_changed_at: 80 } } }));
  await next.later(GONE);
  await next.later(GONE);
  assert.match(next.records.get('N').record.held.join(), /^\[observatory\] needs you: Fix on fix[^,]*$/);
  assert.deepEqual(next.records.get('L').record.sending, []);
});

test('cancelling a queued START frees its slot with the row still present and tells the lead once', async () => {
  const app = await start();
  const { m } = app;
  const batch = m.queueNewTask({ projectId: 'p', text: 'Fix cart', branch: 'fix-cart', report: true }, {});
  const rec = { host: m.HOST, projectId: 'p', leadId: 'L', branch: 'fix-cart', batchId: batch.id, taskId: batch.tasks[0].id, at: Date.now(), reports: true };
  m.updateLeadActs(() => ({ tasks: [rec] }));
  const occupied = () => m.startedTasks('p').filter((t) => t.busy).length;
  assert.equal(occupied(), 1);
  assert.equal(await m.cancelQueuedTask(rec.batchId, rec.taskId), true);
  assert.equal(occupied(), 0);
  assert.equal(m.startedTasks('p')[0].label, 'cancelled');

  await app.later(1000);
  await app.later(10000);
  assert.equal(m.leadActs().tasks[0].told, true);
  assert.equal(app.did().filter((line) => /fix-cart.*cancelled/.test(line)).length, 1);
  assert.equal(app.toLead().match(/cancelled on the Dispatch board/g)?.length, 1);
});
