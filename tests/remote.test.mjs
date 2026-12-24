import test from 'node:test';
import assert from 'node:assert/strict';
import { HERE, offline, onMachine, onThisMac, placed, placeSnapshot, repoKey, twins, unpairedByName, unreachableText } from '../src/nebula/remote.ts';
import { machineOfPath, routeIndex, routeOf } from '../src/nebula/remoteRoute.ts';

const project = (id, repo_path) => ({ id, name: repo_path.split('/').pop(), repo_path, sort_order: 0 });
const worktree = (id, project_id, path) => ({ id, project_id, path, branch: 'main', is_main: true, sort_order: 0 });
const agent = (id, worktree_id, session_id = null) => ({ id, worktree_id, name: id, status: 'finished', session_id, archived: false });
const terminal = (id, worktree_id) => ({ id, worktree_id, name: id, sort_order: 0, alive: true, run_command: null });
const empty = { projects: {}, worktrees: {}, agents: {}, terminals: {}, machineOf: {} };

const macSnap = {
  projects: [project('p1', '/Users/me/code/shop')],
  worktrees: [worktree('w1', 'p1', '/Users/me/code/shop')],
  agents: [agent('a1', 'w1', 'sess-mac')],
  terminals: [terminal('t1', 'w1')],
};
const pcSnap = {
  projects: [project('p9', '/home/me/code/shop'), project('p8', '/home/me/code/render')],
  worktrees: [worktree('w9', 'p9', '/home/me/code/shop'), worktree('w8', 'p8', '/home/me/code/render')],
  agents: [agent('a9', 'w9', 'sess-pc'), agent('a8', 'w8')],
  terminals: [terminal('t9', 'w9')],
};

test("pc's Snapshot joins the Mac's things, each tagged with its machine", () => {
  const s = placeSnapshot(placeSnapshot(empty, null, macSnap), 'pc', pcSnap);
  assert.deepEqual(Object.keys(s.agents).sort(), ['a1', 'a8', 'a9']);
  assert.equal(s.machineOf.a9, 'pc');
  assert.equal(s.machineOf.w8, 'pc');
  assert.equal(s.machineOf.t9, 'pc');
  assert.equal(s.machineOf.a1, undefined);
});

test("the Mac's own Snapshot (a reconnect) keeps pc's things, and pc's replaces only pc's", () => {
  const both = placeSnapshot(placeSnapshot(empty, null, macSnap), 'pc', pcSnap);
  const macAgain = placeSnapshot(both, null, { ...macSnap, agents: [] });
  assert.deepEqual(Object.keys(macAgain.agents).sort(), ['a8', 'a9']);
  const pcAgain = placeSnapshot(both, 'pc', { ...pcSnap, agents: [agent('a7', 'w9')] });
  assert.deepEqual(Object.keys(pcAgain.agents).sort(), ['a1', 'a7']);
  assert.equal(pcAgain.machineOf.a9, undefined, 'a thread pc no longer has is forgotten');
  // An empty Snapshot is how a machine taken out of Settings drops its rows.
  const gone = placeSnapshot(both, 'pc', { projects: [], worktrees: [], agents: [], terminals: [] });
  assert.deepEqual(Object.keys(gone.projects), ['p1']);
  assert.deepEqual(gone.machineOf, {});
});

test("only this Mac's projects are checked against this Mac's disk: pc's folders aren't here to find", () => {
  const s = placeSnapshot(placeSnapshot(empty, null, macSnap), 'pc', pcSnap);
  assert.deepEqual(onThisMac(Object.values(s.projects), s).map((p) => p.id), ['p1']);
});

test('placing one thing keeps the map when nothing changes', () => {
  const m = { a9: 'pc' };
  assert.equal(placed(m, 'a9', 'pc'), m);
  assert.deepEqual(placed(m, 'a10', 'pc'), { a9: 'pc', a10: 'pc' });
  assert.deepEqual(placed(m, 'a9', null), {});
});

test('a project cloned on both machines is one project: its twin is found by repo folder name', () => {
  const s = placeSnapshot(placeSnapshot(empty, null, macSnap), 'pc', pcSnap);
  assert.deepEqual([...twins(s)], [['p9', 'p1']]);
  assert.equal(repoKey('/home/me/code/Shop/'), 'shop');
});

test("a project in a differently named folder joins this Mac's once both are known to be the same GitHub repo", () => {
  const s = placeSnapshot(
    placeSnapshot(empty, null, { ...macSnap, projects: [project('p1', '/Users/me/code/nebula-desktop'), project('p2', '/Users/me/code/blog')] }),
    'pc',
    { ...pcSnap, projects: [project('p9', '/home/me/code/observatory'), project('p8', '/home/me/code/blog-v2')] },
  );
  assert.deepEqual([...twins(s)], []);
  // Only one side known yet: still apart.
  assert.deepEqual([...twins({ ...s, repoOf: { p9: 'yobazy/observatory' } })], []);
  const repoOf = { p1: 'yobazy/observatory', p9: 'yobazy/observatory', p2: 'me/blog', p8: 'me/other' };
  assert.deepEqual([...twins({ ...s, repoOf })], [['p9', 'p1']]);
});

test("only projects with no same-named folder on another machine are asked for their GitHub repo", () => {
  assert.deepEqual(unpairedByName(placeSnapshot(empty, null, macSnap)), []);
  const s = placeSnapshot(
    placeSnapshot(empty, null, { ...macSnap, projects: [project('p1', '/Users/me/code/shop'), project('p2', '/Users/me/code/nebula-desktop')] }),
    'pc',
    pcSnap,
  );
  assert.deepEqual(unpairedByName(s).map((p) => p.id).sort(), ['p2', 'p8']);
});

test('the machine filter: everything, this Mac, or one machine', () => {
  assert.equal(onMachine(null, 'pc'), true);
  assert.equal(onMachine(HERE, null), true);
  assert.equal(onMachine(HERE, 'pc'), false);
  assert.equal(onMachine('pc', 'pc'), true);
  assert.equal(onMachine('pc', null), false);
});

test("a machine's rows grey out until its connection is up", () => {
  const hubs = { pc: { state: 'unreachable' }, studio: { state: 'connected' } };
  assert.equal(offline(hubs, 'pc'), true);
  assert.equal(offline(hubs, 'studio'), false);
  assert.equal(offline(hubs, null), false);
  assert.equal(offline({ pc: { state: 'connecting' } }, 'pc'), true);
});

test('"pc unreachable since 14:02", with the day when it was lost before today', () => {
  const lost = new Date(2026, 11, 10, 14, 2).getTime();
  assert.equal(unreachableText('pc', { since: lost }, new Date(2026, 11, 10, 18, 0).getTime()), 'pc unreachable since 14:02');
  assert.equal(unreachableText('pc', { since: lost }, new Date(2026, 11, 11, 9, 0).getTime()), 'pc unreachable since Dec 10, 14:02');
  assert.equal(unreachableText('pc', undefined), 'pc unreachable');
});

const both = () => placeSnapshot(placeSnapshot(empty, null, macSnap), 'pc', pcSnap);

test("an action on pc's thread goes to pc: reply, archive, restart, attach, the transcript", () => {
  const i = routeIndex(both());
  // The last check before a worktree is removed: the folder its worktrees are in is in no checkout.
  assert.deepEqual(routeOf('cleanup_check', { path: '/pc/shop-worktrees/fix', repo: '/pc/shop', roots: ['/pc/shop-worktrees'] }, routeIndex({ projects: { p: { id: 'p', repo_path: '/pc/shop' } }, worktrees: { w: { id: 'w', path: '/pc/shop-worktrees/fix' } }, agents: {}, terminals: {}, machineOf: { p: 'pc', w: 'pc' } })), { machine: 'pc' });
  assert.deepEqual(routeOf('send_input', { session: { Agent: 'a9' }, data: 'y\r' }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('send', { request: { ArchiveAgent: { id: 'a9', req_id: 4 } } }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('send', { request: { RestartAgent: { id: 'a8' } } }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('send', { request: { Attach: { session: { Terminal: 't9' }, cols: 80, rows: 24 } } }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('send', { request: { CreateAgent: { worktree: 'w9', name: 'x' } } }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('thread_transcript', { session: 'sess-pc', from: 0, kind: 'claude' }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('git_status', { path: '/home/me/code/render/src', base: null }, i), { machine: 'pc' });
});

test("a long paste for pc's thread is saved and read back on pc, where its agent can read the file", () => {
  const i = routeIndex(both());
  assert.deepEqual(routeOf('paste_save', { thread: 'a9', text: 'x' }, i), { machine: 'pc' });
  // Its path is in pc's app folder, not in any checkout: the thread says where.
  assert.deepEqual(routeOf('paste_read', { thread: 'a9', path: '/home/me/.local/share/app/pastes/a9/paste-1.txt', max: 0 }, i), { machine: 'pc' });
  assert.equal(routeOf('paste_save', { thread: 'a1', text: 'x' }, i), null);
  assert.equal(routeOf('paste_read', { thread: 'a1', path: '/Users/me/Library/Application Support/app/pastes/a1/paste-1.txt', max: 0 }, i), null);
});

test("what was carried out for pc's lead is kept on pc, and for this Mac's lead here", () => {
  const i = routeIndex(both());
  assert.deepEqual(routeOf('lead_record_read', { lead: 'a9' }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('lead_record_write', { lead: 'a9', rev: 1, record: { held: [] } }, i), { machine: 'pc' });
  assert.equal(routeOf('lead_record_read', { lead: 'a1' }, i), null);
});

test("a moment sent to pc for a task is saved on pc, where its project is", () => {
  const i = routeIndex(both());
  assert.deepEqual(routeOf('receive_moment', { project: 'p9', name: 'm', files: {} }, i), { machine: 'pc' });
  assert.equal(routeOf('receive_moment', { project: 'p1', name: 'm', files: {} }, i), null);
  // A thread's team is read where the thread runs.
  assert.deepEqual(routeOf('team_read', { agent: 'a9' }, i), { machine: 'pc' });
  assert.equal(routeOf('team_read', { agent: 'a1' }, i), null);
  // Its next prompts are asked of its own agent there; with a command of
  // yours nothing names it, and it runs here (nextprompts.ts suggestAsk).
  assert.deepEqual(routeOf('suggest_prompts', { prompt: 'x', agent: 'a9', kind: 'codex', session: null }, i), { machine: 'pc' });
  assert.equal(routeOf('suggest_prompts', { prompt: 'x', agent: 'a1', kind: 'codex', session: null }, i), null);
  assert.equal(routeOf('suggest_prompts', { prompt: 'x' }, i), null);
  // Don't auto-continue is told to the machine that would do it.
  assert.deepEqual(routeOf('set_thread_health', { agent: 'a9', noContinue: true }, i), { machine: 'pc' });
  assert.equal(routeOf('set_thread_health', { agent: 'a1', noContinue: true }, i), null);
  // The menu a usage limit left in a thread's terminal is its machine's to close.
  assert.deepEqual(routeOf('open_limit_menu', { agent: 'a9' }, i), { machine: 'pc' });
  assert.equal(routeOf('open_limit_menu', { agent: 'a1' }, i), null);
  // What's put away of it is kept there too, for the phone's Decisions and icon.
  assert.deepEqual(routeOf('decisions_put_away', { agent: 'a9', keys: ['a9:4'] }, i), { machine: 'pc' });
  assert.equal(routeOf('decisions_put_away', { agent: 'a1', keys: ['a1:4'] }, i), null);
  // Reading it out of this Mac's moments is never sent anywhere.
  assert.equal(routeOf('moment_bundle', { dir: '/Users/me/Library/Application Support/app/moments/m' }, i), null);
});

test("the Mac's own things, and the app's own connection, stay here", () => {
  const i = routeIndex(both());
  assert.equal(routeOf('send_input', { session: { Agent: 'a1' }, data: 'y' }, i), null);
  assert.equal(routeOf('send', { request: 'Subscribe' }, i), null);
  assert.equal(routeOf('send', { request: { AddProject: { path: '/home/me/code/new', name: null } } }, i), null);
  assert.equal(routeOf('thread_transcript', { session: 'sess-mac' }, i), null);
  assert.equal(routeOf('git_status', { path: '/Users/me/code/shop' }, i), null);
  assert.equal(routeOf('connect', { replace: true }, i), null);
  assert.equal(routeOf('read_settings', {}, i), null);
});

test("Finder, an editor and the app's window are refused for pc's things, with the reason", () => {
  const i = routeIndex(both());
  const r = routeOf('open_in_editor', { path: '/home/me/code/shop/a.ts' }, i);
  assert.match(r.refuse, /on pc/);
  assert.ok(routeOf('plugin:opener|reveal_item_in_dir', { paths: ['/home/me/code/shop'] }, i).refuse);
  assert.equal(routeOf('open_in_editor', { path: '/Users/me/code/shop/a.ts' }, i), null);
  assert.match(routeOf('open_in_app', { path: '/home/me/code/shop/a.ts', within: [] }, i).refuse, /on pc/);
});

test('a command naming things on both machines stays here', () => {
  const i = routeIndex(both());
  assert.equal(routeOf('thread_edits', { sessions: ['sess-mac', 'sess-pc'] }, i), null);
  assert.deepEqual(routeOf('thread_edits', { sessions: ['sess-pc'] }, i), { machine: 'pc' });
});

test('a path goes to the checkout it is inside, the longest that holds it, on a boundary', () => {
  const s = both();
  s.worktrees.w5 = worktree('w5', 'p1', '/home/me/code/shop-mac-copy');
  const i = routeIndex(s);
  assert.equal(machineOfPath('/home/me/code/shop/src/a.ts', i), 'pc');
  assert.equal(machineOfPath('/home/me/code/shop-mac-copy/a.ts', i), null);
  assert.equal(machineOfPath('/elsewhere', i), null);
});

test('with no other machine, nothing is looked at', () => {
  const i = routeIndex(placeSnapshot(empty, null, macSnap));
  assert.equal(i.ids.size, 0);
  assert.equal(routeOf('send_input', { session: { Agent: 'a9' } }, i), null);
});

test("a pc thread's check before done is asked of pc: its checkout's state, its checks, its reviewer and its record", () => {
  const i = routeIndex(both());
  const path = '/home/me/code/shop';
  assert.deepEqual(routeOf('review_state', { path, agent: 'a9' }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('run_checks', { path, checks: ['npm test'], agent: 'a9', careful: false, on: true, claim: 'c' }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('review_task', { path, prompt: 'p', agent: 'a9', careful: false, on: true, command: null, claim: 'c' }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('review_record_read', { agent: 'a9' }, i), { machine: 'pc' });
  assert.deepEqual(routeOf('review_record_write', { agent: 'a9', rev: 0, record: {} }, i), { machine: 'pc' });
  // This Mac's own stay here.
  assert.equal(routeOf('review_state', { path: '/Users/me/code/shop', agent: 'a1' }, i), null);
  assert.equal(routeOf('review_record_write', { agent: 'a1', rev: 0, record: {} }, i), null);
});
