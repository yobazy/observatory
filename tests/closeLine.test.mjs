import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOSE_LINE, withCloseLine } from '../src/nebula/closeLine.ts';
import { withoutAdded, withoutAddedLine } from '../src/nebula/addedLines.ts';
import { buildStartingPrompt } from '../src/nebula/startingPrompt.ts';
import { readVerdict } from '../src/nebula/verdictLine.ts';

test("a Codex thread's first prompt asks for the close verdict, once, and no other agent's does", () => {
  const sent = withCloseLine('Fix the cart. \n', 'codex');
  assert.equal(sent, `Fix the cart.\n\n${CLOSE_LINE}`);
  assert.equal(withCloseLine(sent, 'codex'), sent);
  for (const kind of ['claude', 'cursor', 'open_code']) assert.equal(withCloseLine('Fix the cart.', kind), 'Fix the cart.');
});

test('nothing goes after no prompt, or a slash command', () => {
  for (const text of ['', '  ', '/compact', ' /review main']) assert.equal(withCloseLine(text, 'codex'), text);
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
