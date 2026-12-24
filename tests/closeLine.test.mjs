import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOSE_LINE, withCloseLine } from '../src/nebula/closeLine.ts';
import { withoutAdded, withoutAddedLine } from '../src/nebula/addedLines.ts';
import { buildStartingPrompt } from '../src/nebula/startingPrompt.ts';
import { moveBrief } from '../src/nebula/movebrief.ts';
import { promptContext } from '../src/nebula/replyPassage.ts';
import { criteriaFor } from '../src/nebula/review.ts';
import { readVerdict } from '../src/nebula/verdictLine.ts';

test("a Codex thread's first prompt asks for the close verdict, once, and no other agent's does", () => {
  const sent = withCloseLine('Fix the cart. \n', 'codex');
  assert.equal(sent, `Fix the cart.\n\n${CLOSE_LINE}`);
  assert.equal(withCloseLine(sent, 'codex'), sent);
  for (const kind of ['claude', 'cursor', 'open_code']) assert.equal(withCloseLine('Fix the cart.', kind), 'Fix the cart.');
});

test('nothing goes after no prompt, or a slash command', () => {
  for (const text of ['', '  ', '/compact', ' /review main']) assert.equal(withCloseLine(text, 'codex'), text);
  assert.ok(withCloseLine('/Users/me/shot.png is cut off', 'codex').endsWith(CLOSE_LINE), 'a path is no command');
});

test('the reader and the row leave the line out, beside the others the app adds', () => {
  const task = { text: 'Fix the cart.\n\nIt loses items.', target: 'project', context: [], planCheckpoint: false, report: true };
  const sent = withCloseLine(buildStartingPrompt(task, { kind: 'codex', rules: true }), 'codex');
  assert.equal(withoutAdded(sent), 'Fix the cart.\n\nIt loses items.');
  // As nebula keeps it: one line, cut at 200 characters.
  const said = 'fix the cart '.repeat(12).trim();
  const line = withCloseLine(said, 'codex').replace(/\s+/g, ' ');
  assert.equal(withoutAddedLine(`${line.slice(0, 199)}…`), said);
});

test('the verdicts it asks for are the ones the app reads, before a DONE line too', () => {
  const asked = [...CLOSE_LINE.matchAll(/"((?:✅|🟠|🔴)[^"]*)"/gu)].map((m) => m[1]);
  assert.deepEqual(asked.map((v) => readVerdict(`Fixed.\n\n${v}`)?.tone), ['done', 'wait', 'bad']);
  assert.equal(readVerdict(`Fixed.\n\n${asked[0]}\n\nDONE done: fixed it | evidence: #1 | blockers: none`)?.tone, 'done');
});

test('a thread moved to another project is asked itself, and the brief leaves the old ask out', () => {
  const sent = withCloseLine('Fix the cart.', 'codex');
  const from = { thread: 'Cart', project: 'shop', branch: 'cart', path: '/code/shop' };
  for (const old of [{ prompts: [sent.replace(/\s+/g, ' ')] }, { prompts: [], entries: [{ n: 0, kind: 'you', text: sent, at: 0, steps: [] }] }]) {
    const brief = moveBrief({ ...from, ...old });
    assert.match(brief, /What was asked there:\n- Fix the cart\.\n/);
    assert.equal(withCloseLine(brief, 'codex'), `${brief}\n\n${CLOSE_LINE}`);
  }
  assert.ok(withCloseLine(`Asked there: ${CLOSE_LINE}\n\nPick up from there.`, 'codex').endsWith(CLOSE_LINE));
});

test('a check of the work, and a card on a prompt, go by what you asked', () => {
  const sent = withCloseLine('Fix the cart.', 'codex');
  assert.equal(criteriaFor(null, sent), 'Fix the cart.');
  assert.equal(criteriaFor(null, sent.replace(/\s+/g, ' ')), 'Fix the cart.');
  assert.equal(promptContext([{ n: 0, kind: 'you', text: sent }]).asked, 'Fix the cart.');
});
