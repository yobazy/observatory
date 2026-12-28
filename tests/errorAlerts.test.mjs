import test from 'node:test';
import assert from 'node:assert/strict';
import { alertLine, alertTitle, fixOf, fixOver, fixTask, readAlerts } from '../src/nebula/errorAlerts.ts';

const a = { id: 'x', app: 'desktop', name: 'js', kind: 'uncaught', count: 41, usual: 3, fresh: false, version: '0.28.0', screens: [{ name: 'inbox', count: 25 }], at: Date.parse('2026-12-24T09:00:00Z') };

test('an alert says what, how many, what is usual, where and in which version', () => {
  assert.equal(alertTitle(a), "Observatory's desktop app is failing more than usual");
  assert.equal(alertLine(a), 'Something broke on screen: 41 times in a day, usually 3. On Decisions, in 0.28.0.');
  assert.equal(alertLine({ ...a, fresh: true, version: null, screens: [] }), 'Something broke on screen: 41 times in a day, none in the two weeks before.');
  assert.equal(alertLine({ ...a, screens: [] }), 'Something broke on screen: 41 times in a day, usually 3. In 0.28.0.');
});

test('the fix it starts has the counts and says the screen was not noted when it was not', () => {
  const t = fixTask({ ...a, screens: [], version: null });
  assert.match(t, /desktop app fails more than usual/);
  assert.match(t, /41 times in the 24 hours before 2026-12-24 09:00 UTC; usually 3 a day/);
  assert.match(t, /Version: not noted\n- Screens: not noted/);
});

test('an answer that is not alerts is none', () => {
  assert.deepEqual(readAlerts(undefined), []);
  assert.deepEqual(readAlerts([{ id: 1 }, null, a]), [a]);
});

// As nebula keeps a prompt: one line, cut at 200 characters.
const kept = (text) => { const one = text.replace(/\s+/g, ' '); return one.length > 200 ? `${one.slice(0, 199)}…` : one; };
const thread = (id, text, more = {}) => ({ id, archived: false, status: 'running', recent_prompts: [{ text: kept(text), submitted_at: 1 }], ...more });

test('the thread started with its task is the one fixing it, and no other', () => {
  const mine = thread('mine', fixTask(a));
  assert.equal(fixOf(a, [thread('x', 'Fix the inbox'), mine]), mine);
  assert.equal(fixOf(a, [thread('x', `${fixTask(a)}\nPlease be quick.`)])?.id, 'x');
  // Another error, and the same one told again later.
  assert.equal(fixOf({ ...a, kind: 'rejection' }, [mine]), null);
  assert.equal(fixOf({ ...a, at: a.at + 86_400_000 }, [mine]), null);
  assert.equal(fixOf(a, []), null);
});

test('the longest opening still fits in what nebula keeps', () => {
  const long = { ...a, name: 'command', kind: 'unreachable-machine', count: 10000, fresh: true };
  assert.equal(fixOf(long, [thread('t', fixTask(long))])?.id, 't');
});

test('an open fix comes before one put away, then the newest; one told ten more things is still known', () => {
  const at = (id, submitted_at, archived) => ({ ...thread(id, fixTask(a)), archived, recent_prompts: [{ text: kept(fixTask(a)), submitted_at }] });
  assert.equal(fixOf(a, [at('old', 1, false), at('put-away', 9, true)]).id, 'old');
  assert.equal(fixOf(a, [at('put-away', 9, true), at('old', 1, false), at('new', 2, false)]).id, 'new');
  const told = thread('told', 'And the tests?');
  assert.equal(fixOf(a, [told]), null);
  assert.equal(fixOf(a, [told], 'told'), told);
  assert.equal(fixOf(a, [told, at('new', 2, false)], 'told').id, 'new');
});

test('another can be started once a fix is put away or stopped, not while it runs or has finished', () => {
  const over = (status, archived = false) => fixOver({ status, archived });
  assert.deepEqual([over('running'), over('needs_feedback'), over('finished'), over('terminated'), over('finished', true)], [false, false, false, true, true]);
});
