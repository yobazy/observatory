// What you do in a thread's own window reaches the main one, and the other
// way round: two windows here, each with its own copy of a store, over one
// storage, which tells the others of a write as a browser does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keptApart, SHARED } from '../src/nebula/ownStorage.ts';

const disk = new Map();
const hears = [];
let loading = null;
globalThis.addEventListener = (type, fn) => type === 'storage' && loading && hears.push({ who: loading, fn });

const MAIN = 'main';
const THREAD = 'thread';
const as = {};
for (const who of [MAIN, THREAD]) {
  const tell = (key) => hears.filter((h) => h.who !== who).forEach((h) => within(h.who, () => h.fn({ key })));
  const real = {
    getItem: (k) => disk.get(k) ?? null,
    setItem: (k, v) => (disk.set(k, String(v)), tell(k)),
    removeItem: (k) => (disk.delete(k), tell(k)),
  };
  as[who] = who === THREAD ? keptApart(real, SHARED) : real;
}
/** Run `fn` with the storage window `who` sees. */
function within(who, fn) {
  const was = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: as[who] });
  try {
    return fn();
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: was });
  }
}
/** Each window's own copy of a store. */
async function inBoth(file) {
  const load = async (who) => {
    loading = who;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: as[who] });
    const m = await import(`../src/nebula/${file}.ts?window=${who}`);
    loading = null;
    return (fn) => within(who, () => fn(m));
  };
  return [await load(MAIN), await load(THREAD)];
}

test("a reminder set in a thread's window is the main window's to fire, and one cancelled there doesn't", async () => {
  const [main, thread] = await inBoth('reminders');
  main((m) => m.setReminder('a', 100));
  thread((m) => m.setReminder('b', 50));
  assert.deepEqual(main((m) => m.due(m.pendingReminders(), 200)).map((r) => r.agent), ['b', 'a']);
  thread((m) => m.clearReminder('a'));
  main((m) => m.fired('b', 60));
  assert.deepEqual(main((m) => m.pendingReminders()), []);
  assert.equal(thread((m) => m.reminderFor('b')), null);
  assert.equal(thread((m) => m.isReminder('b', 60)), true);
});

test("check-ins turned off in a thread's window are off for the main one, which sends them, and stay off", async () => {
  const [main, thread] = await inBoth('checkinStore');
  main((m) => m.putCheckIn('a', { on: true, sent: 1 }));
  thread((m) => m.putCheckIn('a', { on: false }));
  assert.deepEqual(main((m) => m.checkIns()), { a: { on: false } });
  main((m) => m.putCheckIn('b', { count: 1 }));
  assert.deepEqual(thread((m) => m.checkIns()), { a: { on: false }, b: { count: 1 } });
});

test("a thread flagged stuck by the main window shows it in its own", async () => {
  const [main, thread] = await inBoth('stuck');
  assert.deepEqual(thread((m) => m.loadStuck()), {});
  main((m) => m.saveStuck({ a: { flags: [] } }));
  assert.deepEqual(thread((m) => m.loadStuck()), { a: { flags: [] } });
});

test("a lead's ask answered in its window isn't still open in the main one", async () => {
  const [main, thread] = await inBoth('leadActions');
  main((m) => m.markActed('lead', 1));
  thread((m) => m.updateLeadActs((s) => ({ answered: [...s.answered, 'lead:1'] })));
  assert.equal(main((m) => m.isAnswered('lead:1')), true);
  main((m) => m.markActed('lead', 2));
  assert.equal(main((m) => m.isAnswered('lead:1')), true);
  assert.equal(thread((m) => m.leadActs().acted.lead), 2);
});

test("what you told a lead's desk shows in both, and its held lines stay", async () => {
  const [main, thread] = await inBoth('leadDeskStore');
  main((m) => m.showHeld('lead', ['a line']));
  thread((m) => m.noteDid('lead', ['You approved it']));
  assert.deepEqual(main((m) => m.deskRecord('lead').did.map((d) => d.line)), ['You approved it']);
  assert.deepEqual(main((m) => m.deskRecord('lead').held), ['a line']);
});

test('a paste sent from one window goes from the other, but not one still saving', async () => {
  const [main, thread] = await inBoth('pastes');
  const saved = { id: 'p', path: '/tmp/p.txt', lines: 50, chars: 900 };
  const saving = { id: 's', path: null, lines: 50, chars: 900 };
  main((m) => m.keepPastes('a', [saved]));
  assert.deepEqual(thread((m) => m.pastesFor('a')), [saved]);
  main((m) => m.keepPastes('b', [saving]));
  thread((m) => m.keepPastes('a', []));
  assert.deepEqual(main((m) => m.pastesFor('a')), []);
  assert.deepEqual(main((m) => m.pastesFor('b')), [saving]);
});

test("passages kept in two windows are all kept, and one removed doesn't come back", async () => {
  const [main, thread] = await inBoth('keptStore');
  const clip = (text, saved) => ({ entry: 4, sourceAt: 1, fingerprint: 9, text, saved, note: '' });
  const texts = (w) => w((m) => m.keptFor('a').map((c) => c.text));
  // Both have read it before either writes, as two mounted readers have.
  assert.deepEqual([texts(main), texts(thread)], [[], []]);
  let heard = 0;
  main((m) => m.onKept(() => heard++));
  main((m) => m.keepPassage('a', clip('A', 1)));
  thread((m) => m.keepPassage('a', clip('B', 2)));
  assert.equal(heard, 2);
  assert.deepEqual([texts(main), texts(thread)], [['B', 'A'], ['B', 'A']]);
  // On the disk too, not only in the thread window's own copy.
  assert.equal(JSON.parse(disk.get('observatory.kept')).a.length, 2);
  main((m) => m.notePassage('a', clip('A', 1), 'check this'));
  thread((m) => m.removePassage('a', clip('B', 2)));
  assert.deepEqual(main((m) => m.keptFor('a')), [{ ...clip('A', 1), note: 'check this' }]);
  // A reminder typed on one the other window removed doesn't bring it back.
  main((m) => m.notePassage('a', clip('B', 2), 'late'));
  assert.deepEqual(texts(thread), ['A']);
});

test("picks you haven't sent are there in the other window", async () => {
  const [main, thread] = await inBoth('keptPicks');
  const picks = (w) => w((m) => m.keptPicks('observatory.picks.latest', (x) => !x.length));
  loading = MAIN;
  const here = picks(main);
  loading = THREAD;
  const there = picks(thread);
  loading = null;
  main(() => here.get('a'));
  thread(() => there.set('a', ['B']));
  assert.deepEqual(main(() => here.get('a')), ['B']);
  main(() => here.set('b', ['C']));
  assert.deepEqual(thread(() => there.get('a')), ['B']);
});

test("a step ticked off in a thread's window is off the main one's list, and the other way round", async () => {
  const [main, thread] = await inBoth('needsTicked');
  assert.deepEqual([...main((m) => m.tickedIn('a:s'))], []);
  thread((m) => m.tick('a:s', ['1:2']));
  assert.deepEqual([...main((m) => m.tickedIn('a:s'))], ['1:2']);
  main((m) => m.tick('a:s', ['3:1']));
  thread((m) => m.tick('a:s', ['1:2'], true));
  assert.deepEqual([...main((m) => m.tickedIn('a:s'))], ['3:1']);
});
