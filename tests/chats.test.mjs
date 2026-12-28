import test from 'node:test';
import assert from 'node:assert/strict';
import { activeChats, byDay, chatsFolder, chatsIn, findChats, isChats, lastSaid } from '../src/nebula/chats.ts';
import { withChatLine } from '../src/nebula/chatLine.ts';
import { withoutAdded, withoutAddedLine } from '../src/nebula/addedLines.ts';
import { withCloseLine } from '../src/nebula/closeLine.ts';
import { groupProjects } from '../src/nebula/projectGroups.ts';
import { twins, unpairedByName } from '../src/nebula/remote.ts';
import { homeRoute } from '../src/nebula/homeRoute.ts';

const chat = (id, at, said = 'hello', extra = {}) => ({ id, name: id, worktree_id: 'w', status: 'finished', status_changed_at: 0, archived: false, recent_prompts: [{ text: said, submitted_at: at }], ...extra });
const world = (agents, repo_path = '/home/me/.local/share/observatory/chats') => ({
  projects: { p: { id: 'p', name: 'chats', repo_path }, shop: { id: 'shop', name: 'shop', repo_path: '/code/shop' } },
  worktrees: { w: { id: 'w', project_id: 'p' }, s: { id: 's', project_id: 'shop' } },
  agents: Object.fromEntries(agents.map((a) => [a.id, a])),
});

test("the folder is known by its end, and a repo called chats isn't it", () => {
  assert.equal(chatsFolder('/home/me/'), '/home/me/.local/share/observatory/chats');
  assert.equal(isChats({ repo_path: chatsFolder('/Users/me') }), true);
  assert.equal(isChats({ repo_path: '/code/chats' }), false);
  assert.equal(isChats({ repo_path: '/code/observatory/chats-app' }), false);
  assert.equal(isChats(undefined), false);
});

test('the chats marked active, newest mark first', () => {
  const chats = [chat('a', 9), chat('b', 5), chat('c', 1)];
  assert.deepEqual(activeChats(chats, { c: 30, a: 20, 'a task': 40 }).map((c) => c.id), ['c', 'a']);
  assert.deepEqual(activeChats(chats), []);
});

test('chats are the folder\'s threads, last spoken in first, without the archived', () => {
  const w = world([chat('old', 1), chat('new', 5), chat('put-away', 9, 'x', { archived: true }), chat('task', 7, 'x', { worktree_id: 's' })]);
  assert.deepEqual(chatsIn(w).map((a) => a.id), ['new', 'old']);
  assert.deepEqual(chatsIn(world([chat('a', 1)], '/code/chats')), []);
});

test('chats are filed by calendar day', () => {
  const now = new Date(2026, 11, 25, 0, 30).getTime();
  const at = (d, h) => new Date(2026, 11, d, h).getTime();
  const days = byDay([chat('a', at(25, 0)), chat('b', at(24, 23)), chat('c', at(19, 1)), chat('d', at(18, 23))], now);
  assert.deepEqual(days.map((g) => [g.day, g.chats.map((c) => c.id)]), [['Today', ['a']], ['Yesterday', ['b']], ['Last 7 days', ['c']], ['Earlier', ['d']]]);
});

test("what a chat is told isn't shown, searched, or taken for your words", () => {
  const sent = withChatLine('Should I move to Lisbon?\n\nOr stay.');
  assert.equal(withoutAdded(sent), 'Should I move to Lisbon?\n\nOr stay.');
  const kept = `${sent.replace(/\s+/g, ' ').slice(0, 199)}…`;
  assert.equal(withoutAddedLine(kept), 'Should I move to Lisbon? Or stay.');
  const c = chat('Moving', 1, kept);
  assert.equal(lastSaid(c), 'Should I move to Lisbon? Or stay.');
  assert.deepEqual(findChats([c], 'conversation'), []);
  assert.deepEqual(findChats([c], 'lisbon moving'), [c]);
});

test('a chat stays a chat whatever the words look like', () => {
  const targets = { projects: [{ id: 'shop', name: 'shop', key: 1 }], assistant: 'Assistant', away: null, lead: false, leads: [], fallback: null };
  const projects = [{ id: 'shop', name: 'shop', about: '', threads: [], at: 0 }];
  for (const text of ['fix the badge in shop', '- one\n- two', "what's waiting on me?"]) assert.deepEqual(homeRoute(text, targets, projects, { to: 'chat' }), { to: 'chat' });
  assert.deepEqual(homeRoute('  ', targets, projects, { to: 'chat' }), { to: 'nothing' });
});

test('a Codex chat is asked for no close verdict', () => {
  assert.equal(withCloseLine(withChatLine('why the sea'), 'codex'), withChatLine('why the sea'));
  assert.notEqual(withCloseLine('fix the badge', 'codex'), 'fix the badge');
});

test("a repo called chats is never taken for the folder on another machine", () => {
  const folder = chatsFolder('/home/me');
  const projects = { here: { id: 'here', name: 'Chats', repo_path: folder }, repo: { id: 'repo', name: 'chats', repo_path: '/code/chats' }, both: { id: 'both', name: 'Chats', repo_path: folder } };
  const machineOf = { repo: 'pc', both: 'pc' };
  assert.deepEqual([...twins({ projects, machineOf })], []);
  assert.deepEqual(unpairedByName({ projects, machineOf }).map((p) => p.id), ['repo']);
  // The other way round: the folder there, a repo here.
  assert.deepEqual([...twins({ projects, machineOf: { here: 'pc', both: 'pc' } })], []);
  const machine = { hostId: 'pc', name: 'pc', online: true, world: { projects } };
  assert.deepEqual(groupProjects([machine], {}).map((g) => g.name), ['chats']);
});
