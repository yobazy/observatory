import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, goToLabel, nextWaiting } from '../src/nebula/goTo.ts';

const item = (name, o = {}) => ({ name, kind: 'thread', needsYou: false, isNew: false, machine: null, recentAt: 0, extra: [], ...o });

// Threads waiting, new and idle on two machines, and two projects.
const fleet = [
  item('Idle docs pass', { machine: 'pc', recentAt: 90 }),
  item('Garden', { kind: 'project', machine: 'pc', recentAt: 50 }),
  item('Sync config', { machine: 'mac', needsYou: true, recentAt: 10 }),
  item('Fix login redirect', { machine: 'pc', isNew: true, recentAt: 40 }),
  item('Tools', { kind: 'project', machine: 'mac', recentAt: 70 }),
  item('Health check', { machine: 'pc', needsYou: true, recentAt: 30 }),
  item('Cart sync retry', { machine: 'mac', isNew: true, recentAt: 60 }),
];

test('rank("") lists what needs you, then what is new, then the most recent, across machines', () => {
  assert.deepEqual(
    rank('', fleet).map((i) => i.name),
    ['Health check', 'Sync config', 'Cart sync retry', 'Fix login redirect', 'Idle docs pass', 'Tools', 'Garden'],
  );
});

test('rank("seo") puts word-start matches first, then matches inside a word, then letters in order', () => {
  const items = [
    item('Session overview'), // s…e…o in order only
    item('Museo landing page'), // inside a word
    item('Fix the SEO meta tags'), // a word starts with it
    item('seoAudit runner'), // the name starts with it
    item('Pricing page'), // no match
    item('Local seo pages', { recentAt: 5 }), // a word starts with it, more recent
  ];
  assert.deepEqual(
    rank('seo', items).map((i) => i.name),
    ['seoAudit runner', 'Local seo pages', 'Fix the SEO meta tags', 'Museo landing page', 'Session overview'],
  );
});

test('rank() takes a capital inside a name as a word start', () => {
  assert.deepEqual(
    rank('sheet', [item('Bottomsheet polish'), item('GoToSheet')]).map((i) => i.name),
    ['GoToSheet', 'Bottomsheet polish'],
  );
});

test('rank() matches the extra text (a branch, the latest prompt) below the name', () => {
  const items = [
    item('Checkout', { extra: ['yobazy/redirect-fix', 'fix the login redirect after signup'] }),
    item('Redirect cleanup'),
    item('Docs', { extra: ['main'] }),
  ];
  assert.deepEqual(rank('redirect', items).map((i) => i.name), ['Redirect cleanup', 'Checkout']);
  assert.deepEqual(rank('signup', items).map((i) => i.name), ['Checkout']);
});

test('rank() needs every word of a query, in any order', () => {
  const items = [item('Cart sync retry'), item('Cart total'), item('Retry the upload', { extra: ['cart'] })];
  assert.deepEqual(rank('retry cart', items).map((i) => i.name), ['Cart sync retry', 'Retry the upload']);
});

test('rank() orders equal matches by needs you, then new, then recent', () => {
  const items = [item('Login a', { recentAt: 9 }), item('Login b', { isNew: true }), item('Login c', { needsYou: true })];
  assert.deepEqual(rank('login', items).map((i) => i.name), ['Login c', 'Login b', 'Login a']);
});

test('rank() leaves out what does not match and ignores case and spaces around the query', () => {
  assert.deepEqual(rank('  GARDEN ', fleet).map((i) => i.name), ['Garden']);
  assert.deepEqual(rank('zzz', fleet), []);
});

test('goToLabel() says Needs you or New, and the machine only when there is more than one', () => {
  assert.equal(goToLabel(item('a', { needsYou: true, isNew: true, machine: 'pc' }), true), 'Needs you · pc');
  assert.equal(goToLabel(item('a', { isNew: true, machine: 'mac' }), true), 'New · mac');
  assert.equal(goToLabel(item('a', { machine: 'pc' }), true), 'pc');
  assert.equal(goToLabel(item('a', { needsYou: true, machine: 'pc' }), false), 'Needs you');
  assert.equal(goToLabel(item('a'), true), '');
});

test('nextWaiting() goes to the waiting thread after this one, round to the first, never this one', () => {
  const w = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(nextWaiting(w, 'a')?.id, 'b');
  assert.equal(nextWaiting(w, 'c')?.id, 'a');
  assert.equal(nextWaiting(w, 'x')?.id, 'a');
  assert.equal(nextWaiting(w, null)?.id, 'a');
  assert.equal(nextWaiting([{ id: 'a' }], 'a'), null);
  assert.equal(nextWaiting([], 'a'), null);
});
