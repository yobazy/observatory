// "More context" on a question in a chat's reply (src/nebula/moreContext.ts):
// it's never an answer, and only that question is asked again.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { contextAsked, contextLine, contextOf } = await import('../src/nebula/moreContext.ts');
const { answersGiven, openDecisions } = await import('../src/nebula/openDecisions.ts');
const { saidShort } = await import('../src/nebula/topTalk.ts');

const QUESTIONS = [
  ['Ship it today?', 'A Yes · B No'],
  ['Merge #12?', 'A Yes · B No'],
  ['**Naming** Which one, 1 A or 2 B?', 'A First · B Second'],
  ['Change the price, or ask first?', 'A Change it · B Ask me · C Yes'],
  ['Is it over, or do I say what changes?', 'A Over · B Say what changes · C Not an answer'],
];
const card = (q, options, more = '') => `**Two things**\n\n**Needs you**\n\n1. ${q}${more}  ${options}`;
const log = (...all) => all.map(([kind, text], n) => ({ n, kind, text }));

test('no question, asked about, comes out answered', () => {
  for (const [q, options] of QUESTIONS)
    for (const second of ['', '\n2. Tell the team?  A Yes · B No']) {
      const said = log(['you', 'hi'], ['claude', card(q, options) + second], ['you', contextLine(q, 1)], ['claude', 'Looking into it.']);
      assert.deepEqual(answersGiven(said)[1] ?? {}, {}, q);
      const open = openDecisions(said, 3, true).flatMap((o) => o.asks.map((a) => a.n));
      assert.deepEqual(open, second ? [1, 2] : [1], q);
    }
});

test('asked again in the same words, it takes the old one’s place and the others stay open', () => {
  for (const [q, options] of QUESTIONS) {
    const said = log(['claude', `${card(q, options)}\n2. Tell the team?  A Yes · B No`], ['you', contextLine(q, 1)], ['claude', card(q, options, ' It came up last night, when the send stopped.')]);
    assert.deepEqual(openDecisions(said, 2, true).map((o) => [o.entry, o.asks.map((a) => a.n)]), [[0, [2]]], q);
  }
});

test('the line is known again, among others too, and the chat shows it short', () => {
  const line = contextLine('**Naming** Which\n one?', 2);
  assert.match(line, /"2\."/);
  assert.equal(contextOf(line), '**Naming** Which one?');
  assert.equal(contextOf('More context, please'), null);
  assert.ok(contextAsked('**Naming** Which one?', ['1 A', `[observatory] x\n${line}`]));
  assert.ok(!contextAsked('Ship it?', [line]));
  assert.equal(saidShort(line), 'More context on “Naming Which one?”');
});

test('the second question asked about comes back as 2, and the first stays 1', () => {
  const two = '**Needs you**\n\n1. Ship it today?  A Yes · B No\n2. Tell the team?  A Yes · B No';
  const said = log(['claude', two], ['you', contextLine('Tell the team?', 2)], ['claude', '**Needs you**\n\n2. Tell the team?  A Yes · B No\n\nThey have not heard yet.']);
  assert.deepEqual(answersGiven(said), {});
  assert.deepEqual(openDecisions(said, 2, true).map((o) => [o.entry, o.asks.map((a) => a.n)]), [[0, [1]]]);
  // Said by number, each goes to its own.
  assert.deepEqual(answersGiven([...said, { n: 3, kind: 'you', text: '2 A' }]), { 2: { 2: 'A' } });
});
