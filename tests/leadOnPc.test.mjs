// A project's lead is acted for by its own machine's server, with every app
// closed (leadHandCopy.ts), and by an app when the server can't: each line
// once, by one of them, whatever is closed, restarted or updated meanwhile.
// Played through the app's own runners (support/leadApp.mjs); the server's
// copy, the lead's machine, nebula and GitHub are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEAD, pcServe, settled, start, until } from './support/leadApp.mjs';

/** Past the time a copy that's gone still counts as there, and a look after it. */
const GONE = 56_000;
const FIX = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const fixer = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, ...over } });

/** One GitHub for every copy: these PRs open and green, with every merge asked for. */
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
/** Everything typed, or waiting in a copy's queue to be. */
const typed = (...copies) => copies.flatMap((x) => [...x.went('send_input').map((a) => a.data), ...Object.values(x.m.getState().queue).flatMap((q) => q.map((i) => i.text))]).join('\n');
const count = (text, part) => text.split(part).length - 1;
/** The server started again: another run of the rules, with what it kept. */
const again = (pc, over = {}) => {
  const { L, ...agents } = pc.m.getState().agents;
  return start({ beside: pc, hand: true, storage: pc.storage, worktrees: FIX, agents, ...over }).then(async (next) => {
    next.put('L', { status: L.status, status_changed_at: L.status_changed_at });
    await settled();
    return next;
  });
};
const did = (copy, part) => count(copy.did().join('\n'), part);

/** An app that's told its lead's machine of the lead, and that machine's
 *  server's copy of the rules beside it. */
async function both(over = {}) {
  const serve = over.serve ?? pcServe();
  const mac = await start({ serve, worktrees: FIX, agents: fixer(), ...over });
  const pc = await start({ beside: mac, hand: true, storage: new Map(), worktrees: FIX, agents: fixer(), ...over });
  return { serve, mac, pc };
}
/** Each copy sees the lead come to rest. */
const rest = async (...copies) => {
  for (const c of copies) await c.rests();
  await settled();
};

test("with the app closed, the server carries out the lead's lines, by the level and cards the app told it", async () => {
  const gh = github(12);
  const { mac, pc } = await both({ github: gh });
  mac.dies();
  await pc.later(GONE);
  pc.says('MERGE #12: green\nNUDGE a1: add the test');
  await rest(pc);
  await pc.later(1_000);
  assert.deepEqual([gh.asked, pc.did()], [[12], ['[observatory] merged #12', '[observatory] nudged a1']]);
  assert.equal(count(typed(pc), 'add the test'), 1);
  // The log says which machine did it.
  assert.deepEqual([...new Set(pc.m.deskRecord('L').did.map((d) => d.by))], ['pc']);
});

test('with both there, only the server acts, and the app shows what it did', async () => {
  const gh = github(12);
  const { mac, pc } = await both({ github: gh });
  await mac.later(11_000);
  await pc.later(1_000);
  pc.says('MERGE #12: green\nNUDGE a1: add the test');
  await rest(mac, pc);
  await pc.later(1_000);
  await mac.later(11_000);
  assert.deepEqual([gh.asked, mac.m.isMine('L'), pc.m.isMine('L')], [[12], false, true]);
  assert.equal(count(typed(mac, pc), 'add the test'), 1);
  assert.deepEqual(mac.m.deskRecord('L').did, pc.m.deskRecord('L').did);
  assert.equal(mac.m.leadActs().nudges.length, 1);
});

test('a server restarted halfway through a line: it is never run again, and the lead hears it may not have gone', async () => {
  let free;
  const gh = github(12, 13);
  const slow = (cmd, a) => (cmd === 'gh_repo_pr_merge' && a.number === 12 ? (gh(cmd, a), new Promise((r) => (free = r))) : gh(cmd, a));
  const { mac, pc } = await both({ github: slow });
  mac.dies();
  await pc.later(GONE);
  pc.says('MERGE #12: green\nMERGE #13: green');
  await rest(pc);
  await until(() => free);
  pc.dies();
  const next = await again(pc, { github: gh });
  await next.later(GONE);
  await next.later(GONE);
  // Said to have gone too late: that run is over.
  free('squash');
  await next.later(GONE);
  assert.deepEqual(gh.asked, [12]);
  assert.match(typed(next), /restarted while carrying out MERGE #12, MERGE #13/);
  // And it goes on from there.
  next.works();
  next.says('MERGE #13: green');
  await rest(next);
  assert.deepEqual(gh.asked, [12, 13]);
});

test('a line written while nothing could act for the lead waits, and is carried out once by whichever comes first', async () => {
  const gh = github(12);
  const { mac, pc } = await both({ github: gh });
  mac.dies();
  pc.dies();
  pc.says('MERGE #12: green');
  await rest(pc);
  await pc.later(8 * 3_600_000);
  const next = await again(pc, { github: gh });
  await next.later(GONE);
  const app = await start({ beside: next, storage: mac.storage, worktrees: FIX, agents: fixer(), github: gh });
  await rest(app);
  await app.later(GONE);
  assert.deepEqual([gh.asked, did(next, 'merged #12')], [[12], 1]);
});

test("your message in between stops the lead's line on the server, and one still waiting in the app holds it back", async () => {
  const gh = github(12, 13);
  const { serve, mac, pc } = await both({ github: gh });
  await pc.later(GONE);
  // Typed in the app while the lead works: it goes when the turn ends.
  mac.works();
  pc.works();
  mac.m.setState((s) => ({ queue: { ...s.queue, L: [{ id: 'q', text: 'wait with the merges' }] } }));
  await mac.later(1_000);
  pc.says('MERGE #12: green');
  await rest(pc);
  await pc.later(GONE);
  assert.deepEqual(gh.asked, []);
  // It reached the lead: what it wrote before is refused.
  mac.m.setState((s) => ({ queue: { ...s.queue, L: [] } }));
  await mac.later(1_000);
  assert.deepEqual([...serve.notes.values()].flatMap((n) => n.words), []);
  pc.told('wait with the merges');
  pc.works();
  pc.says('Understood.');
  await rest(pc);
  await pc.later(GONE);
  assert.deepEqual(gh.asked, []);
  assert.match(typed(pc), /refused MERGE #12/);
});

test('of two copies of the server, one acts', async () => {
  const gh = github(12);
  const { mac, pc } = await both({ github: gh });
  const two = await start({ beside: mac, hand: true, storage: new Map(), worktrees: FIX, agents: fixer(), github: gh });
  await pc.later(GONE);
  pc.says('MERGE #12: green\nNUDGE a1: add the test');
  await Promise.all([pc.rests(), two.rests()]);
  await pc.later(GONE);
  await two.later(GONE);
  assert.deepEqual([gh.asked, count(typed(pc, two, mac), 'add the test')], [[12], 1]);
});

test('an app from before servers acted keeps its lead while open, and a server from before it leaves the lead to the app', async () => {
  // The app doesn't ask, so it doesn't leave the lead either: the record says whose it is.
  const gh = github(12, 13);
  const serve = pcServe();
  const mac = await start({ serve, worktrees: FIX, agents: fixer(), github: gh });
  serve.old = true;
  await mac.later(GONE);
  serve.old = false;
  const answer = serve.answer;
  serve.answer = (cmd, a, app) => (app === mac ? null : answer(cmd, a, app));
  const pc = await start({ beside: mac, hand: true, storage: new Map(), worktrees: FIX, agents: fixer(), github: gh });
  pc.says('MERGE #12: green');
  await rest(mac, pc);
  await pc.later(5_000);
  assert.deepEqual([gh.asked, mac.m.isMine('L'), pc.m.isMine('L')], [[12], true, false]);
  // Closed, the server has it.
  mac.dies();
  await pc.later(2 * GONE);
  pc.works();
  pc.says('MERGE #13: green');
  await rest(pc);
  assert.deepEqual([gh.asked, pc.m.isMine('L')], [[12, 13], true]);
  // The other way round.
  const gh2 = github(12);
  const app = await start({ serve: pcServe({ old: true }), worktrees: FIX, agents: fixer(), github: gh2 });
  app.says('MERGE #12: green');
  await rest(app);
  assert.deepEqual([gh2.asked, app.m.handOf('L')], [[12], null]);
});

test('the switch: off, the server lets the lead go and the app acts; on again, the server has it back', async () => {
  const gh = github(12, 13);
  const { serve, mac, pc } = await both({ github: gh });
  await mac.later(11_000);
  await pc.later(1_000);
  assert.equal(pc.m.isMine('L'), true);
  serve.on = false;
  await pc.later(1_000);
  await mac.later(11_000);
  assert.deepEqual([mac.m.isMine('L'), pc.m.isMine('L')], [true, false]);
  pc.says('MERGE #12: green');
  await rest(mac, pc);
  assert.deepEqual([gh.asked, mac.m.deskRecord('L').did.at(-1).by], [[12], 'your Mac']);
  serve.on = true;
  await pc.later(1_000);
  await pc.later(5_000);
  await mac.later(11_000);
  await pc.later(11_000);
  mac.works();
  pc.works();
  pc.says('MERGE #13: green');
  await rest(mac, pc);
  assert.deepEqual([gh.asked, pc.m.deskRecord('L').did.at(-1).by], [[12, 13], 'pc']);
});

test('a server that stops is followed by the app, and one that comes back takes over again, with the same count of nudges', async () => {
  const gh = github(12);
  const { mac, pc } = await both({ github: gh });
  await mac.later(11_000);
  await pc.later(11_000);
  pc.says('NUDGE a1: one\nNUDGE a1: two\nNUDGE a1: three');
  await rest(mac, pc);
  await pc.later(1_000);
  pc.dies();
  await mac.later(2 * GONE);
  assert.equal(mac.m.isMine('L'), true);
  mac.works();
  mac.says('NUDGE a1: four\nNUDGE a1: five\nNUDGE a1: six\nNUDGE a1: seven');
  await rest(mac);
  await mac.later(1_000);
  const all = typed(mac, pc);
  const went = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].filter((w) => all.includes(w)).length;
  const refused = mac.did().filter((l) => /refused NUDGE/.test(l));
  assert.equal(went + refused.length, 7);
  assert.ok(refused.length > 0, `the limit counts both copies': ${mac.did().join(' / ')}`);
  assert.equal(mac.m.leadActs().nudges.length, went);
});

test('a lower level counts at once, on the server too, for what was said before it', async () => {
  const gh = github(12);
  const { mac, pc } = await both({ github: gh });
  await pc.later(GONE);
  mac.m.setLeadLevel('p', mac.m.allCards().p.lead, 1);
  await settled();
  pc.says('MERGE #12: green');
  await rest(pc);
  await pc.later(1_000);
  assert.deepEqual(gh.asked, []);
  assert.match(pc.did().join(), /refused MERGE #12/);
});

test('a clock put back or forward runs nothing twice and loses nothing', async () => {
  const gh = github(12, 13, 14);
  const { mac, pc } = await both({ github: gh });
  mac.dies();
  await pc.later(GONE);
  pc.says('MERGE #12: green');
  await rest(pc);
  pc.clock.ahead -= 3_600_000;
  await pc.later(1_000);
  pc.works();
  pc.says('MERGE #13: green');
  await rest(pc);
  await pc.later(GONE);
  pc.clock.ahead += 7_200_000;
  await pc.later(1_000);
  pc.works();
  pc.says('MERGE #14: green');
  await rest(pc);
  await pc.later(GONE);
  assert.deepEqual(gh.asked, [12, 13, 14]);
});

test("the server takes a lead as told the desk's rules in the telling the app gave it, so what changed since is still owed", async () => {
  for (const rules of [1, 2]) {
    const mac = await start({ serve: pcServe(), worktrees: FIX, agents: fixer(), storage: new Map([['observatory.leadDesk', JSON.stringify({ L: { told: true, rules } })]]) });
    const pc = await start({ beside: mac, hand: true, storage: new Map(), worktrees: FIX, agents: fixer() });
    await mac.later(11_000);
    await pc.later(11_000);
    await until(() => pc.m.deskRecord('L').told);
    assert.equal(pc.m.deskRecord('L').rules, rules);
    mac.dies();
    pc.dies();
  }
});
