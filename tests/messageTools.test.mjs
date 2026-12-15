// A message's hover toolbar in the Read view (S120): Remind me's times
// (reminders.ts), marks kept across a restart (reactions.ts), Reply's quote
// (messageQuote.ts) and the thread link (handoff.ts). Each import with a new
// query is the app starting again over the same storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { due, dueAt, whenLabel } from '../src/nebula/reminders.ts';
import { messageQuote, quotedText } from '../src/nebula/messageQuote.ts';
import { linkedThread, parseThreadLink, threadLink } from '../src/nebula/handoff.ts';

const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
});
let run = 0;
const launch = (mod) => import(`../src/nebula/${mod}.ts?run=${++run}`);

// Monday 14 December 2026, in this machine's time zone.
const mon = (h, m = 0) => new Date(2026, 11, 14, h, m);
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m).getTime();

test('each Remind me choice at 5:30 PM Monday comes due when it says', () => {
  const now = mon(17, 30);
  assert.equal(dueAt('hour', now), at(14, 18, 30));
  assert.equal(dueAt('evening', now), at(14, 18));
  assert.equal(dueAt('morning', now), at(15, 9));
  assert.equal(dueAt('week', now), at(21, 9));
  assert.equal(dueAt('minute', now), at(14, 17, 31));
});

test('at 11 PM Monday, this evening means tomorrow at 6 PM', () => {
  const now = mon(23);
  assert.equal(dueAt('hour', now), at(15, 0));
  assert.equal(dueAt('evening', now), at(15, 18));
  assert.equal(dueAt('morning', now), at(15, 9));
  assert.equal(dueAt('week', now), at(21, 9));
});

test('in the small hours, tomorrow morning is this morning; next week from a Sunday is the next day', () => {
  assert.equal(dueAt('morning', new Date(2026, 11, 15, 2)), at(15, 9));
  assert.equal(dueAt('week', new Date(2026, 11, 20, 15)), at(21, 9));
});

test('only reminders whose time has come are due, the earliest first', () => {
  const list = [
    { agent: 'b', at: 300 },
    { agent: 'a', at: 100 },
    { agent: 'c', at: 301 },
  ];
  assert.deepEqual(due(list, 300), [
    { agent: 'a', at: 100 },
    { agent: 'b', at: 300 },
  ]);
  assert.deepEqual(due(list, 99), []);
});

test('the thread says when its reminder is due, by day', () => {
  const now = mon(17, 30);
  assert.equal(whenLabel(at(14, 18), now, 'en-US'), 'Today 6:00 PM');
  assert.equal(whenLabel(at(15, 9), now, 'en-US'), 'Tomorrow 9:00 AM');
  assert.equal(whenLabel(at(18, 9), now, 'en-US'), 'Fri 9:00 AM');
  assert.equal(whenLabel(at(21, 9), now, 'en-US'), 'Dec 21, 9:00 AM');
});

test('a reminder is kept across a restart, and once due it marks its own flag', async () => {
  store.clear();
  const app = await launch('reminders');
  app.setReminder('a1', at(15, 9));
  const again = await launch('reminders');
  assert.equal(again.reminderFor('a1'), at(15, 9));
  assert.deepEqual(again.pendingReminders(), [{ agent: 'a1', at: at(15, 9) }]);
  again.fired('a1', 5000);
  assert.equal(again.reminderFor('a1'), null);
  assert.equal(again.isReminder('a1', 5000), true);
  // Flagged again by hand later: an ordinary flag.
  assert.equal(again.isReminder('a1', 6000), false);
  again.settleFired({ a1: 6000 });
  assert.equal((await launch('reminders')).isReminder('a1', 5000), false);
});

test('a mark added twice is removed, and marks are back after a restart', async () => {
  store.clear();
  const app = await launch('reactions');
  assert.equal(app.toggleMark('a1', 4, '👀'), true);
  assert.equal(app.toggleMark('a1', 4, '✓'), true);
  // In the toolbar's order, whatever order they were set in.
  assert.deepEqual(app.marksOn('a1', 4), ['✓', '👀']);
  assert.equal(app.toggleMark('a1', 4, '👀'), false);
  assert.deepEqual(app.marksOn('a1', 4), ['✓']);
  app.toggleMark('a1', 9, '❓');
  const again = await launch('reactions');
  assert.deepEqual(again.marksOn('a1', 4), ['✓']);
  assert.deepEqual(again.marksOn('a1', 9), ['❓']);
  assert.deepEqual(again.marksOn('a2', 4), []);
  again.toggleMark('a1', 4, '✓');
  again.toggleMark('a1', 9, '❓');
  assert.equal(store.get('observatory.marks'), '{}');
});

test("Reply quotes a message's first 200 characters", () => {
  assert.equal(messageQuote('  Short and sweet.\n'), 'Short and sweet.');
  assert.equal(messageQuote("It's the `Promise.all` in **applyAll**"), "It's the Promise.all in applyAll");
  const long = 'word '.repeat(60);
  const q = messageQuote(long);
  assert.equal(q.length, 200);
  assert.equal(q, `${'word '.repeat(39)}word…`);
});

test('a quote of your own message goes out as yours, a reply as its', () => {
  assert.equal(quotedText('ship it today', 'actually wait'), 'About this part of your reply:\n> ship it today\n\nactually wait');
  assert.equal(quotedText('ship it today', 'actually wait', true), 'About this part of my message:\n> ship it today\n\nactually wait');
});

test('a thread link names its thread, and other links are refused', () => {
  assert.equal(threadLink('01K9X-a_b'), 'observatory://thread?agent=01K9X-a_b');
  assert.deepEqual(parseThreadLink(threadLink('01K9X-a_b')), { agent: '01K9X-a_b' });
  // Only characters an agent id has: no spaces, dots, slashes or brackets.
  assert.ok('error' in parseThreadLink(threadLink('01K9 x')));
  assert.ok('error' in parseThreadLink('observatory://thread?agent=a%2F..%2Fb'));
  assert.ok('error' in parseThreadLink('observatory://thread'));
  assert.ok('error' in parseThreadLink('observatory://threads?agent=a'));
  assert.ok('error' in parseThreadLink('https://thread?agent=a'));
});

test('a thread or follow-up link naming constructor or __proto__ is refused when no such thread exists', async () => {
  const { checkFollowUp } = await import('../src/nebula/lead.ts');
  const { parseFollowUp } = await import('../src/nebula/handoff.ts');
  const agents = { a1: { name: 'Fix tests', worktree_id: 'w1' } };
  assert.equal(linkedThread('observatory://thread?agent=a1', agents), agents.a1);
  for (const id of ['constructor', '__proto__', 'toString']) {
    assert.deepEqual(linkedThread(`observatory://thread?agent=${id}`, agents), { error: "That thread isn't here any more." });
    const link = parseFollowUp(`observatory://follow-up?agent=${id}&prompt=x&from=lead1`);
    assert.equal(
      checkFollowUp(link, agents, () => 'p1', { p1: 'lead1' }).error,
      "The follow-up link names a thread Observatory doesn't know.",
    );
  }
});
