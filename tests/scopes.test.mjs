import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeSync, projectRoots } from '../src/nebula/scopes.ts';

const card = (over = {}) => ({ description: '', skills: [], skillNotes: {}, taskKinds: [], policy: 'isolated', concurrency: 1, isHome: false, homeFolder: null, schedulingInstruction: '', pushAfterTurn: false, ...over });
const projects = {
  shop: { id: 'shop', name: 'shop', repo_path: '/code/shop' },
  blog: { id: 'blog', name: 'blog', repo_path: '/code/blog/' },
};
const worktrees = {
  w1: { id: 'w1', project_id: 'shop', path: '/code/shop' },
  w2: { id: 'w2', project_id: 'shop', path: '/code/shop-worktrees/fix' },
  w3: { id: 'w3', project_id: 'blog', path: '/code/blog' },
};
const agent = (id, worktree_id, over = {}) => ({ id, name: `Thread ${id}`, worktree_id, archived: false, ...over });
const agents = {
  t1: agent('t1', 'w2'),
  lead: agent('lead', 'w1', { name: 'Lead shop' }),
  top: agent('top', 'w3', { name: 'Lead' }),
  b1: agent('b1', 'w3'),
  old: agent('old', 'w2', { archived: true }),
  lost: agent('lost', 'gone'),
};
const cards = { shop: card({ lead: { agentId: 'lead', model: '', notes: '~/.config/observatory/leads/shop.md', level: 3 } }), blog: card({ scopeOff: true }) };
const top = { agentId: 'top', notes: '~/.config/observatory/leads/top.md' };

test('one entry per live agent with its project folders, worktree, kind and level', () => {
  const { scopes, worktrees: paths } = scopeSync({ agents, worktrees, projects, cards, top, notesFolder: '/vault/' });
  assert.deepEqual(scopes.agents.map((a) => a.id), ['b1', 'lead', 't1', 'top']);
  const byId = Object.fromEntries(scopes.agents.map((a) => [a.id, a]));
  assert.deepEqual(byId.t1, {
    id: 't1', name: 'Thread t1', kind: 'task', project: 'shop', projectName: 'shop',
    roots: ['/code/shop', '/code/shop-worktrees/fix', '/code/shop-worktrees'],
    worktree: 'w2', worktreePath: '/code/shop-worktrees/fix', level: 3, notes: null, guarded: true,
  });
  assert.equal(byId.lead.kind, 'lead');
  assert.equal(byId.lead.level, 3);
  assert.equal(byId.lead.notes, '~/.config/observatory/leads/shop.md');
  assert.deepEqual(byId.lead.roots, ['/code/shop', '/code/shop-worktrees/fix', '/code/shop-worktrees', '/vault']);
  assert.equal(byId.top.kind, 'top');
  assert.equal(byId.top.level, null);
  assert.equal(byId.top.notes, top.notes);
  assert.equal(byId.b1.level, null);
  assert.deepEqual(paths, ['/code/blog', '/code/shop', '/code/shop-worktrees/fix']);
});

test('a card with "Keep threads to this project" off marks its task threads unguarded, not its leads', () => {
  const { scopes } = scopeSync({ agents, worktrees, projects, cards, top });
  const byId = Object.fromEntries(scopes.agents.map((a) => [a.id, a]));
  assert.equal(byId.b1.guarded, false);
  assert.equal(byId.top.guarded, true);
  assert.equal(byId.t1.guarded, true);
});

test('the same state gives the same sync, whatever order the agents come in', () => {
  const reversed = Object.fromEntries(Object.entries(agents).reverse());
  assert.deepEqual(scopeSync({ agents: reversed, worktrees, projects, cards, top }), scopeSync({ agents, worktrees, projects, cards, top }));
});

test('a project with no repo has no roots', () => {
  assert.deepEqual(projectRoots('nope', { projects, worktrees }), []);
});
