import test from 'node:test';
import assert from 'node:assert/strict';

const clip = (text, saved = 1, note = '') => ({ entry: 4, sourceAt: 1, fingerprint: 9, text, saved, note });

let loads = 0;
/** A fresh copy of the store, as at launch, over a storage holding `from`. */
async function launch(from = {}) {
  const disk = new Map(Object.entries(from).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const on = { full: false };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return disk.size;
      },
      key: (i) => [...disk.keys()][i] ?? null,
      getItem: (k) => disk.get(k) ?? null,
      setItem: (k, v) => {
        if (on.full) throw new Error('QuotaExceededError');
        disk.set(k, String(v));
      },
      removeItem: (k) => void disk.delete(k),
    },
  });
  return { disk, on, m: await import(`../src/nebula/keptStore.ts?load=${++loads}`) };
}
const texts = (m, id) => m.keptFor(id).map((c) => c.text);

test("a deleted thread's passages leave the disk, and the others stay", async () => {
  const { disk, m } = await launch();
  m.keepPassage('gone', clip('private'));
  m.keepPassage('here', clip('mine'));
  m.pruneKept({ here: {} });
  assert.ok(!disk.get('observatory.kept').includes('private'));
  assert.deepEqual(texts(m, 'here'), ['mine']);
  m.pruneKept({});
  assert.equal(disk.has('observatory.kept'), false);
});

test("passages saved by session move to their thread, where they can be found and removed", async () => {
  const { disk, m } = await launch({
    'observatory.kept.a:s1': [clip('old', 1, 'why')],
    'observatory.kept.a:s2': [clip('new', 2)],
    'observatory.kept.gone:s3': [clip('private')],
    'observatory.kept.b:s4': 'not json',
    'observatory.drafts': '{}',
  });
  m.pruneKept({ a: {}, b: {} });
  assert.deepEqual([...disk.keys()].sort(), ['observatory.drafts', 'observatory.kept']);
  assert.ok(!disk.get('observatory.kept').includes('private'));
  assert.deepEqual(m.keptFor('a'), [clip('new', 2), clip('old', 1, 'why')]);
});

test("records by session stay when there's no room to move them", async () => {
  const { disk, on, m } = await launch({ 'observatory.kept.a:s1': [clip('old')] });
  on.full = true;
  m.keptFor('a');
  assert.ok(disk.has('observatory.kept.a:s1'));
});

test('a change storage refused still shows, and is saved with the next one', async () => {
  const { disk, on, m } = await launch();
  assert.equal(m.keepPassage('a', clip('first', 1)), true);
  on.full = true;
  assert.equal(m.keepPassage('a', clip('second', 2)), false);
  assert.deepEqual(texts(m, 'a'), ['second', 'first']);
  on.full = false;
  assert.equal(m.keepPassage('a', clip('third', 3)), true);
  assert.deepEqual(JSON.parse(disk.get('observatory.kept')).a.map((c) => c.text), ['third', 'second', 'first']);
});

test('keeping a passage again brings it to the front with its reminder', async () => {
  const { m } = await launch();
  m.keepPassage('a', clip('one', 1));
  m.notePassage('a', clip('one', 1), 'check');
  m.keepPassage('a', clip('two', 2));
  m.keepPassage('a', clip('one', 3));
  assert.deepEqual(m.keptFor('a'), [clip('one', 1, 'check'), clip('two', 2)]);
});

test('what storage holds that is not a passage is left out', async () => {
  const { m } = await launch({ 'observatory.kept': { a: [null, { text: 3 }, clip('good')], b: 'x' } });
  assert.deepEqual(texts(m, 'a'), ['good']);
  assert.deepEqual(texts(m, 'b'), []);
});
