import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convoQuery,
  hitDate,
  hitThread,
  indexLine,
  jumpTo,
  landingEntry,
  mergeFound,
  nextScope,
  pendingJump,
  projectOfCwd,
  saidApart,
  scopeArgs,
  sessionTitle,
  takeJump,
} from '../src/nebula/convoSearch.ts';

const src = {
  agents: [
    { id: 'a1', session_id: 's-open', worktree_id: 'w-main' },
    { id: 'a2', session_id: 's-gone', worktree_id: 'w-gone-branch' },
    { id: 'a3', session_id: null, worktree_id: 'w-main' },
    { id: 'a4', session_id: 's-other', worktree_id: 'w-other' },
  ],
  worktrees: {
    'w-main': { project_id: 'p1', path: '/work/harbor' },
    'w-branch': { project_id: 'p1', path: '/work/.worktrees/harbor-paint' },
    'w-other': { project_id: 'p2', path: '/work/kiln' },
  },
  projects: { p1: { id: 'p1', repo_path: '/work/harbor' }, p2: { id: 'p2', repo_path: '/work/kiln' } },
  agentId: 'a1',
  projectId: 'p1',
};

test('a leading ? asks conversations, anything else is the usual palette', () => {
  assert.equal(convoQuery('?kiln timer'), 'kiln timer');
  assert.equal(convoQuery('?'), '');
  assert.equal(convoQuery('kiln ?'), null);
});

test('this thread is its session, and a thread with no log yet has nothing to search', () => {
  assert.deepEqual(scopeArgs('thread', src), { sessions: ['s-open'] });
  assert.equal(scopeArgs('thread', { ...src, agentId: 'a3' }), null);
  assert.equal(scopeArgs('thread', { ...src, agentId: null }), null);
});

test('this project is its folders and every thread nebula has in it', () => {
  // a2's worktree is gone, so it isn't the project's by folder; nor by
  // thread, since nebula can't say where it ran.
  assert.deepEqual(scopeArgs('project', src), {
    cwds: ['/work/harbor', '/work/.worktrees/harbor-paint'],
    sessions: ['s-open'],
  });
  assert.equal(scopeArgs('project', { ...src, projectId: null }), null);
  assert.deepEqual(scopeArgs('everything', src), {});
});

test('Tab moves to the next scope that applies, round to the first', () => {
  const can = (s) => s !== 'thread';
  assert.equal(nextScope('project', can), 'everything');
  assert.equal(nextScope('everything', can), 'project');
  assert.equal(nextScope('everything', () => true), 'thread');
});

test('a hit is the nebula thread with its session id, else nobody', () => {
  assert.equal(hitThread(src.agents, { session: 's-other' })?.id, 'a4');
  assert.equal(hitThread(src.agents, { session: 's-unknown' }), null);
});

test('a folder is in the project whose folder or checkout holds it most closely', () => {
  const projects = { ...src.projects, p3: { id: 'p3', repo_path: '/work/harbor/docs-site' } };
  assert.equal(projectOfCwd('/work/harbor/src', projects, src.worktrees)?.id, 'p1');
  assert.equal(projectOfCwd('/work/harbor/docs-site/blog', projects, src.worktrees)?.id, 'p3');
  assert.equal(projectOfCwd('/work/.worktrees/harbor-paint', projects, src.worktrees)?.id, 'p1');
  assert.equal(projectOfCwd('/work/harbor-old', projects, src.worktrees), null);
});

test('a conversation nebula does not know is named by its first prompt', () => {
  assert.equal(sessionTitle({ session: 'abc', firstPrompt: '\n  Paint the lighthouse page blue\nand the header' }), 'Paint the lighthouse page blue');
  assert.equal(sessionTitle({ session: 'abc', firstPrompt: 'x'.repeat(100) }, 10), 'xxxxxxxxx…');
  assert.equal(sessionTitle({ session: '0199aaaa-bbbb', firstPrompt: null }), 'Session 0199aaaa');
});

test('a hit is dated today, yesterday, by day this year, and with its year before', () => {
  const now = new Date(2026, 10, 20, 15, 0).getTime();
  const at = (...d) => new Date(...d).getTime() / 1000;
  assert.equal(hitDate(at(2026, 10, 20, 1, 0), now), 'today');
  assert.equal(hitDate(at(2026, 10, 19, 23, 30), now), 'yesterday');
  assert.equal(hitDate(at(2026, 10, 3, 9, 0), now), '3 Nov');
  assert.equal(hitDate(at(2025, 11, 31, 9, 0), now), '31 Dec 2025');
  assert.equal(hitDate(0, now), '');
});

test('a hit lands on the turn with the match said nearest its time', () => {
  const entries = [
    { n: 0, kind: 'you', text: 'Paint the lighthouse', at: 100 },
    { n: 1, kind: 'steps', text: 'lighthouse', at: 150 },
    { n: 2, kind: 'claude', text: 'The Lighthouse is blue', at: 200 },
    { n: 3, kind: 'you', text: 'thanks', at: 290 },
    { n: 4, kind: 'claude', text: 'lighthouse again', at: 900 },
  ];
  assert.equal(landingEntry(entries, 'LIGHTHOUSE', 280), 2);
  assert.equal(landingEntry(entries, 'lighthouse', 800), 4);
  // Not among what the reader kept, or split by formatting: the turn nearest in time.
  assert.equal(landingEntry(entries, 'kiln', 300), 3);
  assert.equal(landingEntry([], 'kiln', 300), null);
});

test('a jump waits for its thread and is taken once', () => {
  jumpTo({ agentId: 'a1', query: 'kiln', at: 5 });
  const j = pendingJump('a1');
  assert.deepEqual({ ...j, key: 0 }, { agentId: 'a1', query: 'kiln', at: 5, key: 0 });
  assert.equal(pendingJump('a2'), null);
  jumpTo({ agentId: 'a1', query: 'timer', at: 6 });
  takeJump(j.key);
  assert.equal(pendingJump('a1')?.query, 'timer', 'an older jump taken late leaves the newer one');
  takeJump(pendingJump('a1').key);
  assert.equal(pendingJump('a1'), null);
});

const found = (hits, more = {}) => ({ hits, searched: 10, logs: 10, more: false, timedOut: false, stale: false, indexed: true, ms: 4, ...more });

test("two machines' answers are one list: as typed first, then the loose ones, each newest first", () => {
  const mac = found([{ session: 'm1', at: 100 }, { session: 'm2', at: 900, loose: true }]);
  const pc = found([{ session: 'p1', at: 300 }, { session: 'p2', at: 950, loose: true }], { ms: 9 });
  const all = mergeFound([{ machine: null, found: mac }, { machine: 'pc', found: pc }], 3);
  assert.deepEqual(all.hits.map((h) => [h.session, h.machine]), [['p1', 'pc'], ['m1', null], ['p2', 'pc']]);
  assert.deepEqual([all.logs, all.more, all.indexed, all.ms], [20, true, true, 9]);
});

test('an answer is from the index only when every machine used one', () => {
  const parts = [{ machine: null, found: found([], { indexed: false, timedOut: true }) }, { machine: 'pc', found: found([]) }];
  const all = mergeFound(parts, 60);
  assert.deepEqual([all.indexed, all.timedOut, all.more], [false, true, false]);
  assert.equal(mergeFound([], 60).indexed, false);
});

test("a machine's index says where it is in a line", () => {
  const on = { on: true, building: false, done: 0, total: 0, conversations: 1, messages: 41200, bytes: 312e6, error: null };
  assert.equal(indexLine(null), "Can't be reached, or its Observatory needs an update.");
  assert.equal(indexLine({ ...on, on: false }), 'Off. Nothing is kept.');
  assert.equal(indexLine(on), '1 conversation, 41,200 messages, 312 MB');
  assert.equal(indexLine({ ...on, building: true }), 'Finding your conversations…');
  assert.equal(indexLine({ ...on, building: true, done: 40, total: 1200 }), 'Indexing 40 of 1,200 conversations…');
  assert.equal(indexLine({ ...on, building: true, error: 'disk full' }), 'Stopped: disk full');
});

test('a thread found by name is not listed again, and one with a row above comes last', () => {
  const said = ['above', 'named', 'elsewhere', 'gone'].map((id) => ({ agent: { id }, hit: `said in ${id}` }));
  assert.deepEqual(saidApart(said, new Set(['named']), new Set(['above', 'named'])), [
    { agent: { id: 'elsewhere' }, hit: 'said in elsewhere', shown: false },
    { agent: { id: 'gone' }, hit: 'said in gone', shown: false },
    { agent: { id: 'above' }, hit: 'said in above', shown: true },
  ]);
});
