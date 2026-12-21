import test from 'node:test';
import assert from 'node:assert/strict';
import { shortText, sparks } from '../src/nebula/ideaSparks.ts';

const projects = ['shop', 'site', 'admin', 'docs', 'api'].map((name) => ({ name, repo_path: `/r/${name}` }));
const idea = (id, o = {}) => ({ id, text: id, project: null, createdAt: 1, ...o });

test('an idea is cut to a few words, on a word', () => {
  assert.equal(shortText('short one'), 'short one');
  assert.equal(shortText('Checkout: remember the last shipping address so buyers skip a step'), 'Checkout: remember the last shipping…');
  assert.equal(shortText('a\n\nb'), 'a b');
});

test('a round gives the same sparks each time, and another round others', () => {
  const ideas = [idea('wishlist by link', { project: '/r/shop' })];
  const a = sparks(ideas, projects, 0);
  assert.equal(a.length, 3);
  assert.deepEqual(sparks(ideas, projects, 0), a);
  assert.notDeepEqual(sparks(ideas, projects, 1), a);
});

test('sparks spread over projects, and favour the ones with open ideas', () => {
  const ideas = [idea('a', { project: '/r/api' }), idea('b', { project: '/r/api' }), idea('c', { project: '/r/docs' })];
  for (let round = 0; round < 10; round++) {
    const s = sparks(ideas, projects, round);
    assert.equal(new Set(s.map((x) => x.project)).size, 3);
    for (const x of s) assert.ok(['/r/api', '/r/docs', '/r/shop', '/r/site'].includes(x.project), x.project);
  }
});

test('with a project in focus, every spark is about it; done ideas are left out', () => {
  const ideas = [idea('old', { project: '/r/site', doneAt: 5 }), idea('new', { project: '/r/site' })];
  for (let round = 0; round < 6; round++) {
    const s = sparks(ideas, projects, round, 3, '/r/site');
    assert.ok(s.every((x) => x.project === '/r/site'));
    assert.ok(s.every((x) => !x.prompt.includes('“old”')));
  }
});

test('with no projects and no ideas there is nothing to ask about', () => {
  assert.deepEqual(sparks([], [], 0), []);
});
