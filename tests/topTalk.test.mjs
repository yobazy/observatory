import test from 'node:test';
import assert from 'node:assert/strict';
import { notLanded, openCount, talkOf } from '../src/nebula/topTalk.ts';

const S = 1_000_000;
const NOW = (S + 100) * 1000;
const log = (...rows) => rows.map(([kind, text, at], n) => ({ n, kind, text, at: at ?? S + n }));
const ASK = 'Two things.\n\n**Needs you**\n1. Ship?  A Today · B Monday\n2. Email them?  A Yes · B No';
const none = new Set();

test("a routine update doesn't end the decisions you haven't answered; your answer does", () => {
  const e = log(['you', 'start'], ['you', 'what next?'], ['claude', ASK], ['you', '[observatory] leads: none running'], ['claude', 'Noted.']);
  assert.deepEqual(talkOf(e).map((x) => x.n), [1, 2]);
  assert.equal(openCount(e, none, true, NOW), 2);
  const answered = [...e, { n: 5, kind: 'you', text: '1 A, 2 B', at: S + 6 }, { n: 6, kind: 'claude', text: 'On it.', at: S + 7 }];
  assert.equal(openCount(answered, none, true, NOW), 0);
});

test('a decision left behind still counts until it is put away or three days old', () => {
  const e = log(['you', 'start'], ['claude', ASK], ['you', '1 A'], ['claude', 'Shipping.']);
  assert.equal(openCount(e, none, true, NOW), 1);
  assert.equal(openCount(e, new Set([1]), true, NOW), 0);
  assert.equal(openCount(e, none, true, NOW + 4 * 86400e3), 0);
});

test("what it told another thread isn't to you", () => {
  const e = log(['you', 'start'], ['you', '\n[question from session "Fix login"]\nWhich port?\n\nAnswer concisely; your reply is returned to the asking session.'], ['claude', 'Which one?\n\n1. Port?  A 80 · B 81']);
  assert.deepEqual(talkOf(e), []);
  assert.equal(openCount(e, none, true, NOW), 0);
});

test('what you sent shows until the log has it: under held lines, clipped, or in a session that started over', () => {
  const long = 'x'.repeat(9_000);
  const mine = (text, after = 1) => ({ text, after, at: S * 1000 });
  const e = log(['you', 'start'], ['you', 'ok', S - 900], ['you', 'hello\n\n[observatory] leads: none running', S + 2], ['you', long.slice(0, 8_000), S + 3]);
  assert.deepEqual(notLanded([mine('hello'), mine(long), mine('ok')], e).map((m) => m.text), ['ok']);
  assert.deepEqual(notLanded([mine('again', 40)], log(['you', 'again', S + 1])), []);
  assert.equal(notLanded([mine('hello')], undefined).length, 1);
});
