import test from 'node:test';
import assert from 'node:assert/strict';
import { chatItems } from '../src/nebula/projectChat.ts';
import { handedOver, talkRows } from '../src/nebula/talkRows.ts';

const S = 1_800_000_000;
const NOW = (S + 1000) * 1000;
const log = (...rows) => rows.map(([kind, text, at], i) => ({ n: i + 1, kind, text, at: at ?? S + i }));
const rowsOf = (entries, keep) => talkRows(chatItems(entries, { leadId: 'top', noOpening: true }), keep);
const shape = (rows) => rows.map((r) => (r.kind === 'steps' ? `steps ${r.steps.length}` : `${r.item.kind}: ${r.item.text}`));

test('short notes on the way to an answer fold into one row, the answer stays', () => {
  const e = log(['you', 'Is it done?'], ['claude', "I'll check."], ['claude', 'Found a thread for it.'], ['claude', 'Yes, it shipped.']);
  assert.deepEqual(shape(rowsOf(e)), ['me: Is it done?', 'steps 2', 'pet: Yes, it shipped.']);
});

test('a note that asks something, has parts, or stood for a while is not folded', () => {
  const ask = '**Needs you**\n1. Ship?  A Today · B Monday';
  const e = log(['claude', ask], ['claude', 'One.\n\nTwo.'], ['claude', 'An hour before.', S], ['claude', 'Done.', S + 3600]);
  assert.deepEqual(rowsOf(e).map((r) => r.kind), ['item', 'item', 'item', 'item']);
  const short = log(['claude', 'Kept.'], ['claude', 'Done.']);
  assert.deepEqual(shape(rowsOf(short, (n) => n === 1)), ['pet: Kept.', 'pet: Done.']);
});

test('work passed on in one go is one line, each lead named once', () => {
  const e = log(['you', '[observatory] passed to Lead shop\n[observatory] passed to Lead shop\n[observatory] passed to Lead api\n[observatory] passed to Lead docs'], ['claude', 'All went.'], ['you', '[observatory] passed to Lead api']);
  assert.deepEqual(shape(rowsOf(e)), ['event: Passed to the leads of shop, api and docs', 'pet: All went.', 'event: Passed to Lead api']);
});

test("what was handed over says whether it went, the latest for each project, and old ones go", () => {
  const e = log(
    ['claude', 'PASS old: From last week.', S - 5 * 86400],
    ['claude', 'PASS Shop: Rank by stock.\nPASS api: Retry in batches.'],
    ['you', '[observatory] passed to Lead shop\n[observatory] refused PASS api: api has no running lead'],
    ['claude', 'PASS shop: And by price.'],
  );
  assert.deepEqual(
    handedOver(e, NOW).map(({ project, brief, went, why }) => [project, brief, went, why]),
    [['shop', 'And by price.', null, undefined], ['api', 'Retry in batches.', false, 'api has no running lead']],
  );
});

test('work passed on hours apart stays on lines of its own', () => {
  const e = log(['you', '[observatory] passed to Lead shop'], ['claude', 'PASS api: Retry in batches.', S + 72000], ['you', '[observatory] passed to Lead api', S + 72001]);
  assert.deepEqual(shape(rowsOf(e)), ['event: Passed to Lead shop', 'event: Passed to Lead api']);
});
