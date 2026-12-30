import test from 'node:test';
import assert from 'node:assert/strict';
import { restOf } from '../src/nebula/moreActive.ts';

const thread = (id, wrote, changed = wrote) => ({ id, status_changed_at: changed, recent_prompts: [{ text: 'go', submitted_at: wrote }] });
const work = (lead, ...others) => ({ lead, threads: [lead, ...others] });
const ids = (items) => items.map((i) => i.lead.id);

test('the rest leaves out work with any of its threads marked', () => {
  const items = [work(thread('a', 3)), work(thread('b', 2), thread('its review', 1)), work(thread('c', 1))];
  assert.deepEqual(ids(restOf(items, { a: 10, 'its review': 20 })), ['c']);
});

test('the rest goes by when you last wrote, so a thread that moves on by itself keeps its place', () => {
  const items = [work(thread('old, just finished', 1, 99)), work(thread('new', 5))];
  assert.deepEqual(ids(restOf(items)), ['new', 'old, just finished']);
});

test('the rest leaves out work inside a workspace that is in the group', () => {
  const items = [work(thread('a', 3)), work(thread('b', 2), thread('its review', 1)), work(thread('c', 1))];
  assert.deepEqual(ids(restOf(items, {}, (t) => t.id === 'its review')), ['a', 'c']);
});
