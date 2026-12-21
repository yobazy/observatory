import test from 'node:test';
import assert from 'node:assert/strict';
import { messageTime, plainPreview, turnWork, workShows, workedLine } from '../src/nebula/readerTurns.ts';

test('a reply previews as plain words', () => {
  assert.equal(
    plainPreview('## Done\n\nSync applies **one** update at a time, see `sync.ts` and [the PR](https://x/1).\n\n```ts\nconst a = 1;\n```\n\n- in order\n- no races'),
    'Done Sync applies one update at a time, see sync.ts and the PR. in order no races',
  );
  assert.equal(plainPreview('![shot](/a.png) Looks right'), 'Looks right');
  assert.equal(plainPreview('2 * 3 = 6'), '2 * 3 = 6', 'a lone star is not emphasis');
  assert.equal(plainPreview('```sh\nnpm test'), '', 'an unclosed block is still code');
});

let n = 0;
const e = (kind, at, steps = [], text = '') => ({ n: n++, kind, text, at, steps });
const s = (tool, target = '', ok = true) => ({ tool, target, ok });

function thread() {
  n = 0;
  return [
    e('you', 1000, [], 'look into it'),
    e('claude', 1002, [], 'Looking.'),
    e('steps', 1003, [s('Read', '/r/a.ts'), s('Bash', 'npm test', false)]),
    e('claude', 1130, [], 'It reads fine.'),
    e('you', 2000, [], 'fix it'),
    e('steps', 2001, [s('Edit', '/r/a.ts')]),
    e('claude', 2065, [], 'Fixed.'),
    e('steps', 2100, [s('Bash', 'ls')]),
    e('you', 3000, [], 'open a PR'),
    e('steps', 3001, [s('Bash', 'gh pr create --fill')]),
    e('claude', 3010, [], 'Opened.'),
    e('you', 4000, [], 'and again'),
    e('steps', 4001, [s('Read', '/r/b.ts')]),
    e('claude', 4004, [], 'Still going.'),
  ];
}

test('a turn works from its prompt to its last reply', () => {
  const work = turnWork(thread(), false);
  const first = work.get(0);
  assert.deepEqual(first.work, [1, 2], 'steps and what it said on the way, not the last reply');
  assert.equal(first.seconds, 130);
  assert.equal(workedLine(first), 'Worked for 2m 10s');
  assert.equal(first.keepsWork, false);
});

test('a command run after the last reply is not part of the work', () => {
  const work = turnWork(thread(), false);
  assert.deepEqual(work.get(4).work, [5]);
  assert.equal(work.get(4).seconds, 65);
});

test('a turn that changed files or opened a PR keeps its work on screen', () => {
  const work = turnWork(thread(), false);
  assert.equal(work.get(4).keepsWork, true, 'an edit');
  assert.equal(work.get(8).keepsWork, true, 'gh pr create');
  assert.equal(workShows(work.get(4), null), true);
  assert.equal(workShows(work.get(0), null), false, 'a quiet turn folds');
});

test('a turn lists the PRs its commands opened, once each, in order', () => {
  n = 0;
  const pr = (url, ok = true) => ({ ...s('Bash', 'gh pr create --fill', ok), pr: url });
  const a = 'https://github.com/acme/shop/pull/42';
  const b = 'https://github.com/acme/api/pull/7';
  const t = [e('you', 0), e('steps', 1, [pr(a), s('Read', '/a')]), e('claude', 2), e('steps', 3, [pr(b, false), pr(a)]), e('claude', 4)];
  const work = turnWork(t, false).get(0);
  assert.deepEqual(work.prs, [a, b], 'a failed call that printed its PR still opened it');
  assert.equal(work.keepsWork, true);
  assert.deepEqual(turnWork(thread(), false).get(0).prs, []);
});

test('a failed edit is no change', () => {
  n = 0;
  const t = [e('you', 0), e('steps', 1, [s('Edit', '/a', false)]), e('claude', 2)];
  assert.equal(turnWork(t, false).get(0).keepsWork, false);
});

test('the turn under way stays open', () => {
  const live = turnWork(thread(), true).get(11);
  assert.equal(live.ended, false);
  assert.equal(workShows(live, null), true);
  assert.equal(turnWork(thread(), false).get(11).ended, true);
  assert.equal(turnWork(thread(), true).get(0).ended, true, 'only the last turn is live');
});

test('work you have not seen yet stays open', () => {
  const work = turnWork(thread(), false);
  assert.equal(workShows(work.get(0), 2), true);
  assert.equal(workShows(work.get(0), 4), false);
});

test('a stopped turn keeps its work and says it stopped', () => {
  n = 0;
  const t = [e('you', 0), e('steps', 1, [s('Read')]), e('stopped', 9), e('claude', 12)];
  const w = turnWork(t, false).get(0);
  assert.equal(w.stopped, true);
  assert.equal(workShows(w, null), true);
  assert.equal(workedLine(w), 'Stopped after 12s');
});

test('a turn with nothing between prompt and reply has nothing to fold', () => {
  n = 0;
  const t = [e('you', 0), e('claude', 5), e('you', 9), e('steps', 10, [s('Read')])];
  assert.equal(turnWork(t, false).size, 0, 'a reply alone, and steps with no reply after');
});

test('worked-for durations read in minutes and hours', () => {
  assert.equal(workedLine({ seconds: 42, stopped: false }), 'Worked for 42s');
  assert.equal(workedLine({ seconds: 3600 + 300, stopped: false }), 'Worked for 1h 5m');
});

test('a message time is the time today, Yesterday, else the date', () => {
  const now = new Date(2026, 10, 30, 15, 0).getTime();
  const at = (d) => Math.floor(d.getTime() / 1000);
  assert.equal(messageTime(at(new Date(2026, 10, 30, 9, 5)), now, 'en-US'), '9:05 AM');
  assert.equal(messageTime(at(new Date(2026, 10, 29, 21, 30)), now, 'en-US'), 'Yesterday 9:30 PM');
  assert.equal(messageTime(at(new Date(2026, 10, 2, 8, 0)), now, 'en-US'), 'Nov 2, 8:00 AM');
  assert.equal(messageTime(at(new Date(2025, 0, 3, 8, 0)), now, 'en-US'), 'Jan 3, 2025, 8:00 AM');
  assert.equal(messageTime(0, now), '', 'no time logged');
});

test('an inline tool image stays visible when the steps before the final reply fold', () => {
  const prompt = e('you', 100);
  const step = e('steps', 101, [s('Read')]);
  const picture = e('image', 102, [], '/mnt/data/test.png');
  const turn = turnWork([prompt, step, picture, e('claude', 103, [], 'Done.')], false).get(prompt.n);
  assert.deepEqual(turn.work, [step.n]);
});
