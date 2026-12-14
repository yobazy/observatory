import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, matchScore, goToLabel } from '../src/nebula/goTo.ts';

// Threads waiting, new and idle on two machines, and two projects.
const items = [
  { id: 'p:garden', kind: 'project', name: 'garden', recentAt: 500 },
  { id: 'mac/idle', kind: 'thread', name: 'Tidy the README', machine: 'mac', recentAt: 900 },
  { id: 'pc/new', kind: 'thread', name: 'Fix the login redirect', isNew: true, machine: 'pc', recentAt: 300 },
  { id: 'mac/wait', kind: 'thread', name: 'Sync the config', needsYou: true, machine: 'mac', recentAt: 100 },
  { id: 'pc/wait', kind: 'thread', name: 'Ship the release', needsYou: true, machine: 'pc', recentAt: 200 },
  { id: 'p:tools', kind: 'project', name: 'tools', recentAt: 700 },
];
const ids = (xs) => xs.map((x) => x.id);

test('with no text, what needs you comes first, then what is new, then the most recent', () => {
  assert.deepEqual(ids(rank('', items)), ['pc/wait', 'mac/wait', 'pc/new', 'mac/idle', 'p:tools', 'p:garden']);
  assert.deepEqual(ids(rank('   ', items)), ids(rank('', items)));
});

test('a word that starts with the query beats one that only holds it', () => {
  const seo = [
    { id: 'inside', kind: 'thread', name: 'Museo pages', recentAt: 900 },
    { id: 'start', kind: 'thread', name: 'Fix the SEO audit', recentAt: 1 },
    { id: 'prefix', kind: 'project', name: 'seo-site', recentAt: 2 },
    { id: 'none', kind: 'thread', name: 'Ship it', recentAt: 3 },
  ];
  assert.deepEqual(ids(rank('seo', seo)), ['prefix', 'start', 'inside']);
});

test('word starts count inside names in camelCase, kebab-case and after digits', () => {
  assert.equal(matchScore('desk', { name: 'nebulaDesktop' }) < matchScore('desk', { name: 'nebuladesktop' }), true);
  assert.deepEqual(ids(rank('desktop', [{ id: 'a', kind: 'project', name: 'nebula-desktop' }, { id: 'b', kind: 'project', name: 'other' }])), ['a']);
  assert.notEqual(matchScore('v2', { name: 'api v2 rollout' }), null);
});

test('the name beats the extra text, and the extra text still finds it', () => {
  const xs = [
    { id: 'branch', kind: 'thread', name: 'Polish', extra: ['login-fix', 'garden'] },
    { id: 'name', kind: 'thread', name: 'Login page' },
  ];
  assert.deepEqual(ids(rank('login', xs)), ['name', 'branch']);
  assert.deepEqual(ids(rank('garden', xs)), ['branch']);
});

test('every word of the query has to match, in any order, case and accents aside', () => {
  const xs = [
    { id: 'a', kind: 'thread', name: 'Café menu redesign' },
    { id: 'b', kind: 'thread', name: 'Menu fonts' },
  ];
  assert.deepEqual(ids(rank('REDESIGN cafe', xs)), ['a']);
  assert.deepEqual(ids(rank('menu', xs)), ['b', 'a']);
});

test('a fuzzy match takes letters at word starts, after every closer match', () => {
  const xs = [
    { id: 'fuzzy', kind: 'thread', name: 'Fix login redirect' },
    { id: 'plain', kind: 'thread', name: 'flr notes' },
    { id: 'scattered', kind: 'thread', name: 'falafel' },
  ];
  assert.deepEqual(ids(rank('flr', xs)), ['plain', 'fuzzy']);
});

test('equal matches go needs you, then new, then recent', () => {
  const xs = [
    { id: 'old', kind: 'thread', name: 'Deploy docs', recentAt: 1 },
    { id: 'recent', kind: 'thread', name: 'Deploy app', recentAt: 9 },
    { id: 'waits', kind: 'thread', name: 'Deploy api', needsYou: true, recentAt: 0 },
  ];
  assert.deepEqual(ids(rank('deploy', xs)), ['waits', 'recent', 'old']);
});

test('the label says needs you or new, and the machine when there is one', () => {
  assert.equal(goToLabel({ needsYou: true, isNew: true, machine: 'pc' }), 'Needs you · pc');
  assert.equal(goToLabel({ isNew: true }), 'New');
  assert.equal(goToLabel({ machine: 'mac' }), 'mac');
  assert.equal(goToLabel({ machine: null }), '');
});
