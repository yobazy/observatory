import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutAdded, withoutAddedLine } from '../src/nebula/addedLines.ts';
import { CHAT_LINE_BEFORE, withChatLine } from '../src/nebula/chatLine.ts';
import { NEEDS_YOU_REASONS, NEEDS_YOU_REASONS_BEFORE } from '../src/nebula/needsYouWhy.ts';
import { askLine, withAskLine } from '../src/nebula/leadAsk.ts';
import { sentParts } from '../src/nebula/sentParts.ts';
import { buildStartingPrompt } from '../src/nebula/startingPrompt.ts';
import { rowDetail } from '../src/nebula/rowLine.ts';

const ASKS = [
  { project: 'shop', projectLead: true, topLead: false },
  { project: 'shop', projectLead: false, topLead: true },
  { project: 'shop', projectLead: true, topLead: true },
].map(askLine);
const SAID = "what's the status of this?";

// How nebula keeps a prompt: one line, cut at 200 characters.
const kept = (text) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

test('a sent message reads without the ask line, whichever lead it names', () => {
  for (const ask of ASKS) assert.equal(sentParts(withAskLine(SAID, ask)).text, SAID);
});

test('a chat reads without its line, as it is now and as chats already going have it', () => {
  for (const sent of [withChatLine(SAID), `${SAID}\n\n${CHAT_LINE_BEFORE}`]) {
    assert.equal(withoutAdded(sent), SAID);
    assert.equal(withoutAddedLine(kept(sent)), SAID);
  }
});

test('a message reads without the Needs you rule, as it is now and as it was sent before', () => {
  for (const rule of [NEEDS_YOU_REASONS, NEEDS_YOU_REASONS_BEFORE]) assert.equal(withoutAdded(`${SAID}\n\n${rule}`), SAID);
});

test("a lead's task reads without the app's rules, and keeps its own paragraphs, details and plan line", () => {
  const sent = buildStartingPrompt(
    { text: 'Fix the cart.\n\nIt loses items.', target: 'project', context: ['seen on Safari'], planCheckpoint: true, report: true },
    { kind: 'claude', askLine: ASKS[2], rules: true },
  );
  assert.match(sent, /DONE <done/);
  assert.equal(
    withoutAdded(sent),
    "Fix the cart.\n\nIt loses items.\n\nDetails:\n- seen on Safari\n\nBefore you change anything: investigate, then reply with a short numbered plan and stop there. Wait for my approval before going further, and don't edit any files yet.",
  );
});

test('your own words about the ask line stay, and so does your spacing', () => {
  for (const text of [`why is this here: ${ASKS[0]}`, 'Before asking me a question, read the docs.', 'one\n\n\n\ntwo\n', ASKS[0]]) assert.equal(withoutAdded(text), text);
});

test("a row's prompt ends where the app's lines start, wherever nebula cut it", () => {
  for (const ask of ASKS)
    for (const n of [20, 60, 120, 150, 180]) {
      const said = `${'fix the cart '.repeat(20).slice(0, n - 1)}x`;
      assert.equal(withoutAddedLine(kept(withAskLine(said, ask))), said);
    }
  assert.equal(rowDetail({ status: 'finished', recent_prompts: [{ text: kept(withAskLine(SAID, ASKS[1])), submitted_at: 1 }] }, null, null, 'main'), SAID);
});

test('a prompt with nothing added stays as nebula kept it', () => {
  for (const text of [SAID, kept('fix the cart '.repeat(30)), 'do it Before…', '']) assert.equal(withoutAddedLine(text), text);
});
