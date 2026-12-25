// What you said in a message that carries Observatory's own lines to a lead,
// as a prompt's card in Decisions shows it under "You asked".
import test from 'node:test';
import assert from 'node:assert/strict';
import { answerLine, yourWords } from '../src/nebula/leadDesk.ts';
import { promptContext } from '../src/nebula/replyPassage.ts';

const you = (n, text) => ({ n, kind: 'you', text });
const answer = answerLine({ name: 'Melrose hours', text: 'Have you added the 0.25 hours?' }, 'check if it is on there already');

test("your answers show by name, without Observatory's lines around them", () => {
  const sent = `${answer}\n[observatory] nudged 01M9XYPB\n${answerLine({ name: 'Bug report', text: 'Can you paste it?' }, 'you can, right?')}`;
  const said = 'Melrose hours: check if it is on there already\nBug report: you can, right?';
  assert.equal(yourWords(sent), said);
  assert.equal(yourWords(`<pasted_content id="604f">\n${sent}\n</pasted_content>`), said);
  assert.equal(promptContext([you(0, sent)]).asked, said);
});

test('what you typed stays, and a message with none of its lines is untouched', () => {
  assert.equal(yourWords('[observatory] nudged a1\nand ship it'), 'and ship it');
  assert.equal(yourWords('  ship it\n\n- now '), '  ship it\n\n- now ');
});

test('a message that is only its lines gives way to the last one of yours', () => {
  const entries = [you(0, 'log my hours'), you(1, '[observatory] nudged a1')];
  assert.equal(promptContext(entries).asked, 'log my hours');
  assert.equal(promptContext(entries.slice(1)).asked, '');
});
