import test from 'node:test';
import assert from 'node:assert/strict';

const { laneOf, projectBoard, boardBounds, MAX_CARDS } = await import('../src/nebula/miniBoard.ts');
const { formatCountdown, resetsIn, parseReset, resetRows, nearFirst, nextTick } = await import('../src/nebula/resets.ts');

const t = (id, over = {}) => ({
  id, name: `T${id}`, project: 'shop', status: 'running', status_changed_at: 1000, unseen: false, archived: false, line: null, ...over,
});

test('each thread goes in its lane; done only while unseen; archived and idle ones nowhere', () => {
  assert.equal(laneOf(t('a', { status: 'needs_feedback' })), 'needs');
  assert.equal(laneOf(t('a')), 'working');
  assert.equal(laneOf(t('a', { status: 'finished', unseen: true })), 'done');
  assert.equal(laneOf(t('a', { status: 'finished' })), null);
  assert.equal(laneOf(t('a', { archived: true, status: 'needs_feedback' })), null);
  for (const status of ['fresh', 'terminated', 'disconnected']) assert.equal(laneOf(t('a', { status })), null, status);
});

test('lanes put the newest change first, with the card\'s project, name, line and reason', () => {
  const b = projectBoard(
    [
      t('old', { status: 'needs_feedback', status_changed_at: 1, line: 'Which DB?', reason: 'has a question' }),
      t('new', { status: 'needs_feedback', status_changed_at: 9, line: '  Run   tests? ' }),
      t('w', { line: 'x'.repeat(300) }),
    ],
    50,
  );
  assert.deepEqual(b.needs.map((c) => c.id), ['new', 'old']);
  assert.deepEqual(b.needs[1], { id: 'old', project: 'shop', thread: 'Told', line: 'Which DB?', at: 1, reason: 'has a question' });
  assert.equal(b.needs[0].line, 'Run tests?');
  assert.equal(b.working[0].line.length, 110);
  assert.deepEqual(b.done, []);
  assert.equal(b.at, 50);
});

test('a lane shows at most MAX_CARDS', () => {
  const many = Array.from({ length: MAX_CARDS + 5 }, (_, i) => t(`a${i}`, { status_changed_at: i }));
  const b = projectBoard(many, 0);
  assert.equal(b.working.length, MAX_CARDS);
  assert.equal(b.working[0].id, `a${MAX_CARDS + 4}`);
});

test('saved bounds are used only when a window could take them', () => {
  assert.deepEqual(boardBounds({ x: 10.4, y: -20, width: 340, height: 540 }), { x: 10, y: -20, width: 340, height: 540 });
  assert.equal(boardBounds({ x: 0, y: 0, width: 100, height: 540 }), null);
  assert.equal(boardBounds({ x: 0, y: 0, width: 340 }), null);
  assert.equal(boardBounds(null), null);
});

const M = 60_000;
const H = 60 * M;

test('countdowns floor to whole units and leave a zero unit out', () => {
  assert.equal(formatCountdown(47 * M + 59_000), '47m');
  assert.equal(formatCountdown(3 * H + 54 * M), '3h 54m');
  assert.equal(formatCountdown(2 * H), '2h');
  assert.equal(formatCountdown(6 * 24 * H + 7 * H + 30 * M), '6d 7h');
  assert.equal(formatCountdown(3 * 24 * H), '3d');
  assert.equal(formatCountdown(30_000), 'under a minute');
  assert.equal(formatCountdown(0), 'now');
  assert.equal(formatCountdown(-5), 'now');
  assert.equal(resetsIn(2 * H + 14 * M, 0), 'resets in 2h 14m');
  assert.equal(resetsIn(0, 10), 'resets now');
});

// 2026-11-30T12:00:00Z
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

test('a limit line says when it resets, in every form the CLIs print', () => {
  assert.equal(parseReset('Claude AI usage limit reached|1764518400', NOW), 1764518400 * 1000);
  assert.equal(parseReset("■ You've hit your usage limit. Try again in 2 hours 5 minutes.", NOW), NOW + 2 * H + 5 * M);
  assert.equal(parseReset('Usage limit reached, try again in 45m', NOW), NOW + 45 * M);
  // 3pm in New York on Nov 30 is 20:00 UTC (EST, UTC-5).
  assert.equal(parseReset("You've hit your limit · resets 3pm (America/New_York)", NOW), Date.UTC(2026, 10, 30, 20, 0));
  // 9am New York has passed at 12:00 UTC? 9am EST = 14:00 UTC: still ahead today.
  assert.equal(parseReset('resets 9am (America/New_York)', NOW), Date.UTC(2026, 10, 30, 14, 0));
  // 6am New York (11:00 UTC) has passed: tomorrow.
  assert.equal(parseReset('resets 6am (America/New_York)', NOW), Date.UTC(2026, 11, 1, 11, 0));
  assert.equal(parseReset('resets Dec 2, 10:30am (UTC)', NOW), Date.UTC(2026, 11, 2, 10, 30));
  // Codex 0.180's own, for a reset on another day.
  const later = "You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 27th, 2026 5:21 PM.";
  assert.equal(parseReset(later, NOW), new Date(2026, 11, 27, 17, 21).getTime());
  assert.equal(parseReset('try again at Dec 1st, 2026 9:00 AM', NOW), new Date(2026, 11, 1, 9, 0).getTime());
  assert.equal(parseReset('Quota exceeded', NOW), null);
});

test('reset rows: provider windows and limit lines, soonest first, past ones dropped', () => {
  const windows = [
    { source: 'codex', window: 'secondary', windowMinutes: 10080, usedPercent: 10.4, resetsAt: NOW / 1000 + 3 * 86400, seenAt: 0 },
    { source: 'codex', window: 'primary', windowMinutes: 300, usedPercent: 42.6, resetsAt: NOW / 1000 + 3600, seenAt: 0 },
    { source: 'codex', window: 'primary', windowMinutes: 300, resetsAt: NOW / 1000 - 3600, seenAt: 0 },
  ];
  // "in 30 minutes" counts from when the line was seen, 10 minutes ago, so
  // the countdown moves as time passes; one seen 2 hours ago is over.
  const rows = resetRows(
    windows,
    [
      { label: 'Fix login (Codex)', text: 'try again in 30 minutes', at: NOW - 10 * M },
      { label: 'Old', text: 'try again in 30 minutes', at: NOW - 2 * H },
      { label: 'X', text: 'no time here', at: NOW },
    ],
    NOW,
  );
  assert.deepEqual(rows, [
    { label: 'Fix login (Codex)', at: NOW + 20 * M },
    { label: 'Codex, 5-hour window', usedPercent: 43, at: NOW + H },
    { label: 'Codex, weekly window', usedPercent: 10, at: NOW + 3 * 24 * H },
  ]);
  assert.deepEqual(resetRows(undefined, [], NOW), []);
  // The plans' own numbers win over the logs', provider by provider; a
  // window that has just reset is empty with no countdown.
  const plan = (provider, session) => ({ provider, status: 'ok', session, weekly: null, fableWeekly: null, monthly: null, extra: null, plan: null, error: null, updatedAt: NOW });
  const at = (usedPercent, resetsAt) => ({ usedPercent, windowMinutes: 300, resetsAt });
  assert.deepEqual(resetRows(windows, [], NOW, { providers: [plan('claude', at(34, NOW + 2 * H)), plan('codex', at(83, NOW - M))] }), [
    { label: 'Claude, 5-hour window', usedPercent: 34, at: NOW + 2 * H },
    { label: 'Codex, 5-hour window', usedPercent: 0, at: null },
  ]);
  assert.equal(resetRows(windows, [], NOW, { providers: [plan('codex', null)] }).length, 2);
});

test('the countdown ticks when its shown minute, or hour past a day, changes', () => {
  assert.equal(nextTick([NOW + 90_000], NOW), 30_001);
  // Never faster than once a second, even exactly on a minute.
  assert.equal(nextTick([NOW + 2 * M], NOW), 1_000);
  assert.equal(nextTick([NOW + 2 * 24 * H + 30 * M], NOW), 30 * M + 1);
  assert.equal(nextTick([], NOW), 60_000);
});

test('the Limits card puts what is nearly used up first, and leaves the rest as they come', () => {
  const r = (label, usedPercent) => ({ label, at: 1, ...(usedPercent === undefined ? {} : { usedPercent }) });
  const rows = [r('a', 79), r('b', 80), r('thread'), r('c', 97), r('d', 10)];
  assert.deepEqual(nearFirst(rows).map((x) => x.label), ['c', 'b', 'a', 'thread', 'd']);
});
