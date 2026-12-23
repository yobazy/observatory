import test from 'node:test';
import assert from 'node:assert/strict';
import { listedRepo, underListed } from '../src/nebula/ideaProject.ts';
import { groupIdeas } from '../src/nebula/ideaList.ts';

const p = (id, name, repo_path) => ({ id, name, repo_path, sort_order: 0 });
const s = {
  projects: { shop: p('shop', 'shop', '/Users/me/shop'), 'pc-shop': p('pc-shop', 'shop', '/data/repos/shop'), 'pc-only': p('pc-only', 'jobs', '/data/repos/jobs') },
  machineOf: { 'pc-shop': 'pc', 'pc-only': 'pc' },
};
const idea = (id, project) => ({ id, text: id, project, createdAt: 1 });

test("an idea saved under pc's copy of a project goes with this Mac's, saved before or now", () => {
  assert.equal(listedRepo(s, '/data/repos/shop'), '/Users/me/shop');
  const ideas = underListed(s, [idea('a', '/Users/me/shop'), idea('b', '/data/repos/shop')]);
  assert.deepEqual(groupIdeas(ideas, ['/Users/me/shop']).map((g) => g.ideas.map((i) => i.id)), [['a', 'b']]);
});

test("Unsorted, a project only pc has and one that's gone keep their own", () => {
  for (const repo of [null, '/data/repos/jobs', '/gone', '/Users/me/shop']) assert.equal(listedRepo(s, repo), repo);
  const ideas = [idea('a', null), idea('b', '/data/repos/jobs')];
  assert.equal(underListed(s, ideas), ideas);
});
