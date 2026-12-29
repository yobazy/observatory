import test from 'node:test';
import assert from 'node:assert/strict';
import { firstFound, isWords, placeFound, projectsNamed, stillSays } from '../src/nebula/projectSearch.ts';
import { readsEvenly } from './support/speed.mjs';

const project = (name, repo_path = `/Users/me/code/${name}`) => ({ id: name, name, repo_path });
const names = (p) => [p.name];
const found = (projects, q, prefs = {}, of = names) => projectsNamed(projects, q, prefs, of).map((p) => p.id);

test('words are searched for; a tag, or nothing, is the list\'s own', () => {
  assert.equal(isWords('cart'), true);
  assert.equal(isWords(' #work'), false);
  assert.equal(isWords('  '), false);
});

test('a name starting with the words comes first, then a word in it, then inside one', () => {
  const list = ['metadata', 'big-data', 'shop', 'data-pipeline'].map((n) => project(n));
  assert.deepEqual(found(list, ' Data '), ['data-pipeline', 'big-data', 'metadata']);
  assert.deepEqual(found([project('xart art'), project('part')], 'art'), ['xart art', 'part'], 'a later word counts too');
});

test('one kind of match keeps the list\'s order', () => {
  assert.deepEqual(found([project('shop-web'), project('shop-api')], 'shop'), ['shop-web', 'shop-api']);
});

test('folder, tag and path find a project after every name', () => {
  const list = [project('api', '/Users/me/clients/api'), project('site'), project('blog'), project('client-notes')];
  const prefs = { projectFolders: [{ id: 'f', name: 'Clients', projects: ['/Users/me/code/site'] }], projectTags: { '/Users/me/code/blog': ['client'] } };
  assert.deepEqual(found(list, 'client', prefs), ['client-notes', 'api', 'site', 'blog']);
});

test('your home folder\'s name is in every path, so it finds nothing', () => {
  assert.deepEqual(found([project('shop'), project('blog', '/home/me/blog')], 'me'), []);
  assert.deepEqual(found([project('shop')], 'users'), []);
});

test('a paired project is found by its name on the other machine', () => {
  const of = (p) => (p.id === 'nebula-desktop' ? [p.name, 'observatory'] : [p.name]);
  assert.deepEqual(found([project('shop'), project('nebula-desktop')], 'observ', {}, of), ['nebula-desktop']);
});

test('found threads go under their projects, each once: those named keep their place, the rest follow as found', () => {
  const [shop, blog, api] = ['shop', 'blog', 'api'].map((n) => project(n));
  const rows = [
    { id: 't1', in: 'api' },
    { id: 't2', in: 'shop' },
    { id: 't3', in: 'blog' },
    { id: 't4', in: 'api' },
    { id: 't5', in: 'gone' },
    { id: 't6', in: undefined },
  ];
  const got = placeFound([shop, blog, api], [shop], rows, (r) => r.in);
  assert.deepEqual(got.holding.map((p) => p.id), ['api', 'blog']);
  assert.deepEqual([...got.under].map(([id, rs]) => [id, rs.map((r) => r.id)]), [['api', ['t1', 't4']], ['shop', ['t2']], ['blog', ['t3']]]);
  assert.deepEqual(got.loose.map((r) => r.id), ['t5', 't6']);
});

test('a hidden project, listed last, still beats a path or folder match by its name', () => {
  const list = [project('billing-api', '/Users/me/shop-clients/billing-api'), project('my-shop'), project('shop')];
  assert.deepEqual(found(list, 'shop'), ['shop', 'my-shop', 'billing-api']);
  assert.deepEqual(found([project('shop-web'), project('shop')], 'shop'), ['shop-web', 'shop'], 'an equal match keeps it after the others');
});

test('↵ opens the first project named, else the first thread found, as the list has them', () => {
  const [shop, blog] = [project('shop'), project('blog')];
  const rows = [{ id: 'gone', in: 'x' }, { id: 'b', in: 'blog' }, { id: 's', in: 'shop' }];
  const at = (named, rs) => firstFound(named, placeFound([shop, blog], named, rs, (r) => r.in));
  assert.deepEqual(at([shop], rows), { project: shop });
  assert.deepEqual(at([], rows), { row: rows[1] }, 'one in a listed project before one whose project is not');
  assert.deepEqual(at([], [rows[0]]), { row: rows[0] });
  assert.equal(at([], []), null);
});

test('typing on keeps only the lines that say the new words too', () => {
  const hit = { before: 'where does the ', matched: 'Cart', after: ' get written' };
  assert.equal(stillSays(hit, 'cart get '), true);
  assert.equal(stillSays(hit, 'cartqqq'), false);
});

test('thousands of projects and threads are searched well within a keystroke', () => {
  const made = (n) => {
    const list = Array.from({ length: n }, (_, i) => project(`project-${i}`));
    const prefs = { projectFolders: [{ id: 'f', name: 'All', projects: list.map((p) => p.repo_path) }] };
    return { list, prefs, rows: Array.from({ length: n * 10 }, (_, i) => ({ in: `project-${i % n}` })) };
  };
  const search = ({ list, prefs, rows }) => {
    const named = projectsNamed(list, 'ject-1', prefs, names);
    placeFound(list, named, rows, (r) => r.in);
    return named;
  };
  assert.equal(search(made(2000)).length, 1111);
  readsEvenly(search, made, 2000);
});
