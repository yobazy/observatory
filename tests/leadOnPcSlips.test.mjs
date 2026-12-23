// Ways a lead's line or news could slip through between its machine's server
// and the apps, each found by a review of S165: an app that's behind on a
// change, a restart at the wrong moment, the switch turned off partway.
// Played as in leadOnPc.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEAD, pcServe, settled, start } from './support/leadApp.mjs';

const GONE = 56_000;
const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const fixer = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, ...over } });
const typed = (...copies) => copies.flatMap((x) => [...x.went('send_input').map((a) => a.data), ...Object.values(x.m.getState().queue).flatMap((q) => q.map((i) => i.text))]).join('\n');
const count = (text, part) => text.split(part).length - 1;
const rest = async (...copies) => {
  for (const c of copies) await c.rests();
  await settled();
};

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

/** One nebula for every copy: worktrees and threads it's asked for, there for
 *  all to see. `hold` keeps CreateAgent from being answered. */
function nebula() {
  const n = { copies: [], made: [], hold: false };
  n.daemon = (what) => {
    if (what === 'CreateWorktree') {
      const id = `w${10 + n.made.length}`;
      const branch = n.copies.flatMap((c) => c.asked('CreateWorktree')).at(-1).branch;
      n.show({ worktrees: { [id]: { id, project_id: 'p', path: `/r-wt/${branch}`, branch, is_main: false } } });
      return { Worktree: id };
    }
    if (what === 'CreateAgent') {
      const a = n.copies.flatMap((c) => c.asked('CreateAgent')).at(-1);
      const id = `t${n.made.length + 1}`;
      n.made.push(a.starting_prompt);
      n.show({ agents: { [id]: { id, name: 'Task', worktree_id: a.worktree, kind: 'claude', session_id: `s-${id}`, status: 'running', status_changed_at: Date.now(), archived: false, alive: true, unseen: false } } });
      return n.hold ? new Error('cut off') : { Agent: id };
    }
    return null;
  };
  n.show = ({ worktrees = {}, agents = {} }) => {
    for (const c of n.copies) c.m.setState((s) => ({ worktrees: { ...s.worktrees, ...worktrees }, agents: { ...s.agents, ...agents } }));
  };
  return n;
}
async function copy(n, over) {
  const c = await start({ daemon: n.daemon, dispatch: true, ...over });
  n.copies.push(c);
  return c;
}
const passes = async (c, times = 6) => {
  for (let i = 0; i < times; i++) await c.later(5_000);
};

/** The server's next run: `a1` as it is by then. */
const next = async (pc, a1) => {
  const { L } = pc.m.getState().agents;
  const run = await start({ beside: pc, hand: true, storage: pc.storage, worktrees: FIX, agents: { a1 } });
  run.put('L', { status: L.status, status_changed_at: L.status_changed_at });
  await settled();
  return run;
};

test('a level lowered on one Mac stays lowered when another, whose card is behind, changes something else', async () => {
  const gh = github(12);
  const serve = pcServe();
  const a = await start({ serve, worktrees: FIX, agents: fixer(), github: gh });
  const b = await start({ beside: a, storage: new Map(), worktrees: FIX, agents: fixer(), github: gh });
  const pc = await start({ beside: a, hand: true, storage: new Map(), worktrees: FIX, agents: fixer(), github: gh });
  await pc.later(GONE);
  a.m.setLeadLevel('p', a.m.allCards().p.lead, 1);      // on Mac A: Suggest only
  await settled(); await a.m.tellHands(); await pc.later(3_000);
  a.dies();                                              // A asleep
  await pc.later(2_000);
  b.m.setLeadMaxTasks('p', b.m.allCards().p.lead, 3);    // on B: an unrelated edit of the card
  await settled(); await b.m.tellHands(); b.dies(); await pc.later(3_000);
  pc.works();
  pc.time.t = Math.floor(Date.now() / 1000) + 100;
  pc.says('MERGE #12: green');
  await rest(pc); await pc.later(GONE);
  const { level, maxTasks } = pc.m.allCards().p.lead;
  assert.deepEqual([level, maxTasks, gh.asked], [1, 3, []]);
  assert.match(pc.did().join(), /refused MERGE #12/);
});

test('a budget set on one Mac holds, though another without it opens or changes something else', async () => {
  const serve = pcServe();
  const a = await start({ serve, worktrees: FIX, agents: fixer(), state: { prefs: { dailyBudget: 1, dispatchCap: 3 } } });
  const b = await start({ beside: a, storage: new Map(), worktrees: FIX, agents: fixer(), state: { prefs: { dispatchCap: 3 } } });
  const pc = await start({ beside: a, hand: true, storage: new Map(), worktrees: FIX, agents: fixer() });
  await pc.later(3_000);

  // Mac A changes something of its own, so it is heard last and with a time.
  a.m.setState((s) => ({ prefs: { ...s.prefs, taskBudget: 5 } }));
  await a.later(11_000); await a.m.tellHands(); await pc.later(3_000);
  b.m.setState((s) => ({ prefs: { ...s.prefs, careDefault: 'x' } }));
  await b.later(11_000); await b.m.tellHands(); await pc.later(3_000);
  assert.equal(pc.m.getState().prefs.dailyBudget, 1);
});

test('a failed review, which only the app sees, reaches the lead while the server acts for it', async () => {
  const run = async (on) => {
    const serve = pcServe({ on });
    const a = await start({ serve, worktrees: FIX, agents: fixer({ status: 'finished' }) });
    const pc = await start({ beside: a, hand: true, storage: new Map(), worktrees: FIX, agents: fixer({ status: 'finished' }) });
    await pc.later(3_000); await a.later(11_000); await pc.later(6_000); await a.later(11_000);
    a.m.saveReview('a1', { state: 'failed', key: 'k1', fails: 1, at: Date.now(), findings: ['bug'], summary: 'broken' });
    for (let i = 0; i < 24; i++) { await a.later(10_000); await pc.later(10_000); }
    const text = a.toLead() + pc.toLead() + JSON.stringify(a.record().held);
    return count(text, 'failed: Fix');
  };
  assert.equal(await run(false), 1, 'the app alone');
  assert.equal(await run(true), 1, 'with the server acting');
});

const DONE = 'All good.\nDONE done: fixed the cart | evidence: 12 tests pass | blockers: none';
const turns = () => [{ n: 0, kind: 'you', text: 'Fix the cart.', at: 1 }, { n: 1, kind: 'claude', text: DONE, at: Math.floor(Date.now() / 1000) }];

test('switched off during a merge: the server isn\'t done until the merge is, and a report that came in meanwhile is told', async () => {
  const n = nebula();
  let free;
  const gh = github(12);
  const slow = (cmd, a) => (cmd === 'gh_repo_pr_merge' ? (gh(cmd, a), new Promise((r) => (free = r))) : gh(cmd, a));
  const serve = pcServe();
  const mac = await copy(n, { serve, turns, github: slow });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map(), turns, github: slow });
  mac.dies();
  await pc.later(GONE);
  pc.says('START fix-cart: Fix the cart.');
  await pc.rests();
  await passes(pc);
  assert.match(pc.did().join(), /started fix-cart/);
  pc.works();
  pc.time.t = Math.floor(Date.now() / 1000) + 100;
  pc.says('MERGE #12: green');
  await pc.rests();
  await settled(); await passes(pc, 3);
  serve.on = false;              // Settings > Machines: off
  await pc.later(3_000);
  await pc.later(1_000);
  assert.deepEqual([serve.beat.leads, serve.beat.left > 0], [[], true]);

  pc.put('t1', { status: 'finished', status_changed_at: Date.now() });
  await pc.later(1_000); await pc.later(5_000);
  free('squash');
  await passes(pc);
  assert.deepEqual([serve.beat.left, pc.record().holder, pc.record().doing], [0, null, null]);
  // The app takes over.
  const app = await copy(n, { beside: pc, serve, storage: mac.storage, turns, github: gh, worktrees: pc.m.getState().worktrees, agents: (({ L, ...a }) => a)(pc.m.getState().agents) });
  await app.rests(); await passes(app, 20); await app.later(2 * GONE); await passes(app, 10);
  assert.equal(count(typed(pc, app) + app.record().held.join('\n'), 'DONE done: '), 1);
  assert.deepEqual(gh.asked, [12]);
});

for (const [name, quiet, die] of [['no restart', 56_000, false], ['restart after 1 s quiet', 1_000, true], ['restart after 20 s quiet', 20_000, true], ['restart after 1 h quiet', 3_600_000, true], ['down 60 s, 1 h quiet', 3_600_000, 'slow']]) test(`a thread that finishes while the server restarts is told to its lead: ${name}`, async () => {
  const serve = pcServe();
  const mac = await start({ serve, worktrees: FIX, agents: fixer() });
  const pc = await start({ beside: mac, hand: true, storage: new Map(), worktrees: FIX, agents: fixer() });
  mac.dies();
  await pc.later(GONE);
  await pc.later(quiet);
  const done = { ...pc.m.getState().agents.a1, status: 'finished', status_changed_at: Date.now() };
  let cur = pc;
  if (die) { pc.dies(); if (die === 'slow') pc.clock.ahead += 60_000; cur = await next(pc, done); } else pc.put('a1', done);
  for (let i = 0; i < 24; i++) await cur.later(5_000);
  assert.equal(count(typed(pc, ...(cur === pc ? [] : [cur])) + cur.record().held.join('\n'), 'finished: Fix'), 1);
});

test('a release left for the Mac isn\'t cut by one that missed the level being lowered', async () => {
  const serve = pcServe();
  const a = await start({ serve, worktrees: FIX, agents: fixer() });
  const pc = await start({ beside: a, hand: true, storage: new Map(), worktrees: FIX, agents: fixer(), dispatch: true });
  await pc.later(GONE);
  a.dies();
  await pc.later(GONE);
  pc.time.t = Math.floor(Date.now() / 1000) - 100;
  pc.says('RELEASE cut-030: cut 0.30');
  await pc.rests(); await pc.later(5_000);
  // Mac A opens and lowers the lead to Suggest
  const a2 = await start({ beside: pc, serve, storage: a.storage, level: 4, worktrees: FIX, agents: fixer({}) });
  a2.put('L', { status: 'running' });
  a2.m.setLeadLevel('p', a2.m.allCards().p.lead, 1);
  await settled(); await a2.m.tellHands(); await pc.later(3_000);
  a2.dies();
  // Mac B, whose card still says level 4, opens
  const b = await start({ beside: pc, serve, storage: new Map(), dispatch: true, worktrees: FIX, agents: fixer({}) });
  b.put('L', { status: 'finished', status_changed_at: pc.m.getState().agents.L.status_changed_at });
  for (let i = 0; i < 8; i++) await b.later(10_000);
  assert.deepEqual([b.m.allBatches().length, b.m.allCards().p.lead.level], [0, 1]);
  assert.match(b.did().join(), /refused RELEASE cut-030/);
});

test('nudges typed at the same moment are each counted, and the sixth is refused', async () => {
  const pc = await start({ serve: pcServe(), worktrees: FIX, agents: fixer() });
  await pc.later(11_000);
  const now = Date.now;
  const at = now();
  pc.says(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].map((w) => `NUDGE a1: ${w}`).join('\n'));
  Date.now = () => at + 5_000;
  try {
    await rest(pc);
    for (let i = 0; i < 10; i++) await settled();
  } finally {
    Date.now = now;
  }
  const went = pc.m.leadActs().nudges;
  const refused = pc.did().filter((l) => /refused NUDGE/.test(l)).length;
  assert.equal(new Set(went.map((n) => n.at)).size, went.length);
  assert.deepEqual([went.length + refused, refused > 0], [8, true]);
});

for (const gone of ['stopped', 'its machine out of sight']) test(`a level lowered while the lead is ${gone} stays lowered`, async () => {
  const gh = github(12);
  const serve = pcServe();
  const a = await start({ serve, worktrees: FIX, agents: fixer(), github: gh });
  const pc = await start({ beside: a, hand: true, storage: new Map(), worktrees: FIX, agents: fixer(), github: gh });
  await pc.later(56_000);
  // The user picks 4 (Run it), as from the card.
  a.m.setLeadLevel('p', a.m.allCards().p.lead, 4);
  for (let i = 0; i < 4; i++) { await a.later(11_000); await pc.later(6_000); }
  const L = a.m.getState().agents.L;
  if (gone === 'stopped') a.put('L', { archived: true });
  else a.m.setState((s) => { const { L: _, ...agents } = s.agents; return { agents }; });
  a.m.setLeadLevel('p', a.m.allCards().p.lead, 1);
  assert.equal(a.m.allCards().p.lead.level, 1);
  // back again
  a.m.setState((s) => ({ agents: { ...s.agents, L: { ...L, archived: false } } }));
  for (let i = 0; i < 6; i++) { await a.later(11_000); await pc.later(6_000); }
  pc.works();
  pc.time.t = Math.floor(Date.now() / 1000) + 100;
  pc.says('MERGE #12: green');
  await pc.rests(); await a.rests(); await settled(); await pc.later(56_000); await a.later(56_000);
  assert.deepEqual([a.m.allCards().p.lead.level, gh.asked], [1, []]);
});

for (const off of [false, true]) test(`a pending task held by its project's budget stays held, switched off: ${off}`, async () => {
  const n = nebula();
  const serve = pcServe();
  const a = await start({ serve, daemon: n.daemon, state: { prefs: { dispatchCap: 1 } } });
  a.m.saveCard('p', { ...a.m.allCards().p, dailyBudget: 1 });
  await settled(); await a.m.tellHands();
  const pc = await copy(n, { beside: a, hand: true, storage: new Map() });
  a.dies();
  const usage = (cost) => ({ sources: [], files: 1, buckets: [{ source: 'claude', session: 'zz', cwd: '/r', model: 'claude-opus-5', hour: Math.floor(Date.now() / 3_600_000) * 3600, input: 1, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, recordedCost: cost }] });
  pc.m.setState({ usage: usage(0.1) });
  await pc.later(56_000);
  pc.says('START one: first.\nSTART two: second.');
  await pc.rests();
  await passes(pc);
  pc.m.setState({ usage: usage(50) });
  pc.put('t1', { status: 'finished', status_changed_at: Date.now(), archived: true });
  await passes(pc, 8);
  const held = n.made.length;
  if (off) serve.on = false;
  await passes(pc, 12);
  assert.equal(n.made.length, held);
  if (off) assert.equal(serve.beat.left, 0);
});

test('a serve that never learns what was spent starts nothing under a budget, and says so once', async () => {
  const n = nebula();
  const a = await start({ serve: pcServe(), daemon: n.daemon });
  a.m.saveCard('p', { ...a.m.allCards().p, dailyBudget: 1 });
  await settled();
  await a.m.tellHands();
  const pc = await copy(n, { beside: a, hand: true, storage: new Map() });
  a.dies();
  await pc.later(GONE);
  pc.m.setState({ usage: null });
  pc.says('START one: first.');
  await pc.rests();
  await passes(pc, 90);
  assert.equal(n.made.length, 0);
  assert.equal(count(typed(pc) + pc.record().held.join('\n'), "can't add up what's been spent"), 1);
});

// The lead's thread started over, as Restart and a change of model do it.
const L2 = { id: 'L2', name: 'Lead shop', worktree_id: 'w0', kind: 'claude', session_id: 'lead2', status: 'finished', status_changed_at: 500, archived: false, alive: true, unseen: false };
const restart = (c) => {
  c.put('L', { archived: true });
  c.m.setState((s) => ({ agents: { ...s.agents, L2 } }));
  c.m.saveCard('p', { lead: { ...c.m.allCards().p.lead, agentId: 'L2', after: ['L'] } });
};
const rested = () => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'finished', status_changed_at: Date.now(), archived: false, alive: true, unseen: false } });
const safe = (cmd) => (cmd === 'thread_turn' ? { said: '✅ Safe to close', saidEnd: '✅ Safe to close' } : [{ n: 1, kind: 'claude', text: '✅ Safe to close', at: 1 }]);
const toL2 = (c) => c.m.deskRecord('L2').did.map((d) => d.line).join('\n');

test('a release left for the Mac by a lead that was restarted is told to the one there now, once', async () => {
  const n = nebula();
  const mac = await copy(n, { serve: pcServe() });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
  mac.dies();
  await pc.later(GONE);
  pc.says('RELEASE v1-2: the cart works');
  await pc.rests();
  await passes(pc);
  const app = await copy(n, { beside: pc, storage: mac.storage });
  restart(app);
  pc.put('L', { archived: true });
  pc.m.setState((s) => ({ agents: { ...s.agents, L2 } }));
  await settled();
  await app.m.tellHands();
  for (let i = 0; i < 8; i++) {
    await app.later(5_000);
    await pc.later(5_000);
  }
  assert.equal(n.made.length, 0);
  assert.equal(count(toL2(pc), 'you asked for RELEASE v1-2, which was still waiting. It wasn\'t done'), 1);
  assert.equal(pc.records.get('L-acts').record.later.every((l) => l.by.done), true);
});

test('a START that waits outlives its lead being restarted: it starts once, and the new one hears', async () => {
  const n = nebula();
  const mac = await copy(n, { serve: pcServe(), state: { prefs: { dailyBudget: 1000 } } });
  const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
  await pc.later(GONE);
  pc.says('START cart: build the cart');
  await pc.rests();
  await passes(pc);
  assert.equal(n.made.length, 0);
  restart(mac);
  pc.put('L', { archived: true });
  pc.m.setState((s) => ({ agents: { ...s.agents, L2 } }));
  await settled();
  await mac.m.tellHands();
  await passes(pc, 4);
  pc.m.setState({ usage: { generatedAt: 0, since: 0, buckets: [] } });
  for (let i = 0; i < 10; i++) {
    await pc.later(5_000);
    await mac.later(5_000);
  }
  assert.equal(n.made.length, 1);
  assert.equal(count(toL2(pc), 'started cart'), 1);
});

test('a line left just as its lead was restarted is told too, and one claimed only to be told of was never run', async () => {
  const pc = await copy(nebula(), { serve: pcServe() });
  await pc.later(GONE);
  pc.says('RELEASE v1-1: first');
  await pc.rests();
  restart(pc);
  await passes(pc);
  const left = (id, by) => ({ id, kind: 'mac', leadId: 'L', projectId: 'p', action: { kind: 'release', branch: id, brief: 'x' }, n: 1, at: 1, noted: Date.now(), ...(by ? { by } : {}) });
  const was = pc.records.get('L-acts');
  pc.records.set('L-acts', { rev: was.rev + 1, record: { ...was.record, later: [left('v2'), left('v3', { copy: 'unrun|gone', at: Date.now() - 600_000 })] } });
  await passes(pc, 40);
  const heard = toL2(pc);
  for (const v of ['v2', 'v3']) assert.equal(count(heard, `RELEASE ${v}, which was still waiting. It wasn't done`), 1);
});

for (const how of ['starts', 'fails'])
  test(`a waiting START that ${how} between a restarted lead's two threads is told to the new one`, async () => {
    const n = nebula();
    const mac = await copy(n, { serve: pcServe(), state: { prefs: { dailyBudget: 1000 } } });
    const pc = await copy(n, { beside: mac, hand: true, storage: new Map() });
    await pc.later(GONE);
    pc.says('START cart: build the cart');
    await pc.rests();
    await passes(pc);
    // The old one is closed; the new one isn't there yet.
    for (const c of [pc, mac]) c.put('L', { archived: true });
    await mac.m.tellHands();
    if (how === 'fails') pc.m.updateTask(pc.m.allBatches()[0].id, pc.m.allBatches()[0].tasks[0].id, { state: 'failed', note: 'no room on disk' });
    else pc.m.setState({ usage: { generatedAt: 0, since: 0, buckets: [] } });
    await passes(pc, 8);
    assert.equal(n.made.length, how === 'starts' ? 1 : 0);
    restart(mac);
    pc.m.setState((s) => ({ agents: { ...s.agents, L2 } }));
    await settled();
    await mac.m.tellHands();
    await passes(pc, 12);
    assert.equal(count(toL2(pc), how === 'starts' ? 'started cart' : 'refused START cart: no room on disk'), 1);
  });

for (const [what, stop, said] of [
  ['nothing said since', () => {}, null],
  ['you told the lead to keep it', (pc) => (pc.told('keep that thread'), pc.works(), pc.says('OK, keeping it.')), /didn't ARCHIVE a1/],
  ['the level lowered since', (pc) => pc.m.setLeadLevel('p', pc.m.allCards().p.lead, 1), /didn't ARCHIVE a1/],
])
  test(`an ARCHIVE held for its rest, ${what}`, async () => {
    const n = nebula();
    const over = { worktrees: FIX, agents: rested(), turns: safe };
    const mac = await copy(n, { serve: pcServe(), ...over });
    const pc = await copy(n, { beside: mac, hand: true, storage: new Map(), ...over });
    mac.dies();
    await pc.later(GONE);
    // By this copy's clock, which starts over with it.
    pc.put('a1', { status_changed_at: Date.now() });
    pc.says('ARCHIVE a1: done');
    await pc.rests();
    await passes(pc);
    pc.time.t = Math.floor(Date.now() / 1000) + 5;
    stop(pc);
    await pc.rests();
    for (let i = 0; i < 9; i++) await pc.later(5 * 60_000);
    assert.equal(pc.asked('ArchiveAgent').length, said ? 0 : 1);
    if (said) assert.match(pc.did().join('\n'), said);
  });
