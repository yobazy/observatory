import test from 'node:test';
import assert from 'node:assert/strict';
import { alike, answersAsk, partsOf, readBlock, withoutFences } from '../src/nebula/replyBlocks.ts';
import { draftFor, onDraftAdded, addToDraft, putSaid } from '../src/nebula/drafts.ts';
import { formAnswers, formSaid, formText, ticksDone, ticksSaid, ticksText, withSaid } from '../src/nebula/blockForm.ts';
import { barAt, ticksOf } from '../src/nebula/blockChart.ts';
import { askingIn, heldText } from '../src/nebula/blockHeld.ts';
import { wordsOf } from '../src/nebula/blockText.ts';
import { answersTo, asksYou, isCard, readCard } from '../src/nebula/replycard.ts';
import { readsEvenly } from './support/speed.mjs';

const F = '```';
const fence = (name, body) => `${F}obs-${name}\n${body}\n${F}`;
const block = (name, body, how = '') => readBlock(name, body.split('\n'), how);

const COMPARE = `2. Where should the log live?
A SQLite ★
  Setup: none
  Cost: free
  Address: http://localhost:5432
B Postgres
  Setup: a server
  Cost: free`;

test('a comparison is read as options, a value a trait, and the decision it is about', () => {
  const c = block('compare', COMPARE);
  assert.equal(c.title, 'Where should the log live?');
  assert.equal(c.ask, 2);
  assert.deepEqual(c.traits, ['Setup', 'Cost', 'Address']);
  assert.deepEqual(c.options, [
    { letter: 'A', name: 'SQLite', pick: true, values: ['none', 'free', 'http://localhost:5432'] },
    { letter: 'B', name: 'Postgres', pick: false, values: ['a server', 'free', ''] },
  ]);
  assert.deepEqual(alike(c), [false, true, false]);
});

test('options without letters keep their names whole', () => {
  const c = block('compare', 'A new app\n  Cost: 5\nThe old one\n  Cost: 0');
  assert.deepEqual(c.options.map((o) => [o.letter, o.name]), [[null, 'A new app'], [null, 'The old one']]);
  assert.equal(c.title, '');
});

test('a comparison that is not one is refused', () => {
  assert.equal(block('compare', 'A One\n  Cost: 5'), null);
  assert.equal(block('compare', 'A One\n  Cost: 5\nB Two\n  just words'), null);
  assert.equal(block('compare', 'A One\n  Cost: 5\n  Cost: 6\nB Two\n  Cost: 1'), null);
  assert.equal(block('compare', 'One ★\n  Cost: 5\nTwo ★\n  Cost: 1'), null);
});

test('a column answers a decision only when both mean the same thing by its letter', () => {
  const c = block('compare', COMPARE);
  const ask = (a, b, more = {}) => ({ n: 2, options: [{ letter: 'A', label: a }, { letter: 'B', label: b }], ...more });
  assert.equal(answersAsk(c, ask('**SQLite**', 'Postgres, on pc')), true);
  assert.equal(answersAsk(c, ask('Postgres', 'SQLite')), false);
  assert.equal(answersAsk(c, { ...ask('SQLite', 'Postgres'), n: 1 }), false);
  assert.equal(answersAsk(c, ask('SQLite', 'Postgres', { superseded: true })), false);
  assert.equal(answersAsk(c, ask('SQL', 'Postgres')), false);
  assert.equal(answersAsk(c, undefined), false);
});

test('a checklist has done, open and skipped items', () => {
  const l = block('checklist', 'Before release\n[x] Tests pass\n- [ ] Try it on the phone\n    with the sound on\n[-] New icon');
  assert.equal(l.title, 'Before release');
  assert.deepEqual(l.items, [
    { state: 'done', text: 'Tests pass' },
    { state: 'open', text: 'Try it on the phone with the sound on' },
    { state: 'skipped', text: 'New icon' },
  ]);
  assert.equal(block('checklist', 'Title\n[ ] One\nstray'), null);
  assert.equal(block('checklist', '[ ] One\n[x] One'), null);
});

test('a chart reads its numbers, unit and series', () => {
  const c = block('chart', 'Cost by day\nSeries: before, after\nMon 10:30: $1,204.50, $3\nTue: -$2, –');
  assert.equal(c.as, 'bar');
  assert.deepEqual(c.series, ['before', 'after']);
  assert.deepEqual(c.points, [
    { label: 'Mon 10:30', values: [1204.5, 3], said: ['$1,204.50', '$3'] },
    { label: 'Tue', values: [-2, null], said: ['−$2', '–'] },
  ]);
  assert.equal(block('chart', 'a: 1 ms\nb: 2 ms', 'line').as, 'line');
});

test('a chart with mixed units, missing numbers or an unknown kind is refused', () => {
  assert.equal(block('chart', 'a: 10 ms\nb: 2 s'), null);
  assert.equal(block('chart', 'a: 10, 20\nb: 2, 3'), null);
  assert.equal(block('chart', 'Series: x, y\na: 10, 20\nb: 2'), null);
  assert.equal(block('chart', 'a: ten'), null);
  assert.equal(block('chart', 'a: –'), null);
  assert.equal(block('chart', 'a: 1\nb: 2', 'pie'), null);
  assert.equal(block('chart', 'a: 1', 'line'), null);
});

test('bars share one zero, and a line gets round numbers up its side', () => {
  const c = block('chart', 'a: 30\nb: -10');
  assert.deepEqual(barAt(c, 30), { from: 0.25, size: 0.75, zero: 0.25 });
  assert.deepEqual(barAt(c, -10), { from: 0, size: 0.25, zero: 0.25 });
  assert.deepEqual(ticksOf(block('chart', 'a: 12\nb: 47', 'line')), { at: [0, 20, 40, 60], decimals: 0 });
  assert.deepEqual(ticksOf(block('chart', 'a: 0.98\nb: 0.99', 'line')).at, [0.98, 0.9825, 0.985, 0.9875, 0.99]);
  assert.deepEqual(ticksOf(block('chart', 'a: 0\nb: 0', 'line')).at.length > 1, true);
  assert.deepEqual(barAt(block('chart', 'a: 0'), 0), { from: 0, size: 0, zero: 0 });
});

test('pictures are files, never addresses', () => {
  assert.deepEqual(block('shots', 'The list\nBefore: /tmp/my shots/a.png\nAfter: `~/b.jpg`\nshots/c.webp').shots, [
    { caption: 'Before', path: '/tmp/my shots/a.png' },
    { caption: 'After', path: '~/b.jpg' },
    { caption: '', path: 'shots/c.webp' },
  ]);
  for (const bad of ['Look: https://example.com/a.png', '//example.com/a.png', 'Look: file:///a.png', 'Look: /etc/passwd', 'A title'])
    assert.equal(block('shots', bad), null, bad);
});

const FORM = 'Invoice details\nDue in: [30] days\nCurrency: (USD) | EUR | GBP\nInclude VAT: yes | no\nNote: [ ]';

test('a form has boxes and choices, with what each starts at', () => {
  const f = block('form', FORM);
  assert.equal(f.title, 'Invoice details');
  assert.deepEqual(f.fields, [
    { label: 'Due in', kind: 'text', start: '30', unit: 'days' },
    { label: 'Currency', kind: 'choice', start: 'USD', options: ['USD', 'EUR', 'GBP'] },
    { label: 'Include VAT', kind: 'choice', start: '', options: ['yes', 'no'] },
    { label: 'Note', kind: 'text', start: '', unit: '' },
  ]);
  assert.equal(block('form', 'Title only'), null);
  assert.equal(block('form', 'T\nName: Bob'), null);
  assert.equal(block('form', 'T\nName: [a]\nName: [b]'), null);
});

test('a form is answered in a message that reads back as the same answers', () => {
  const f = block('form', FORM);
  const values = { 'Due in': '14', 'Include VAT': 'no' };
  const text = formText(f, values);
  assert.equal(text, 'My answers to “Invoice details”:\n- Due in: 14 days\n- Currency: USD\n- Include VAT: no\n- Note: (left blank)');
  assert.deepEqual(formSaid(f, `1 A\n\n${text}\n\nThanks`), { 'Due in': '14', Currency: 'USD', 'Include VAT': 'no', Note: '' });
  assert.equal(formSaid(f, 'go ahead'), null);
  assert.equal(formSaid(f, null), null);
});

test('what you typed stays on its line, so it cannot pass for another answer', () => {
  const f = block('form', 'Name: [ ]\nAge: [ ]');
  assert.equal(formText(f, { Name: 'Bo\n- Age: 9' }), 'My answers:\n- Name: Bo - Age: 9\n- Age: (left blank)');
});

test("a form's answers are not taken for a decision's", () => {
  const { asks } = readCard('**Ship it?**\n\n**Needs you**\n1. Merge it?  A Yes · B No');
  const said = formText(block('form', FORM), { 'Include VAT': 'yes' });
  assert.deepEqual(answersTo(asks, said, 'own'), {});
  assert.deepEqual(answersTo(asks, said), {});
  assert.deepEqual(answersTo(asks, `1 B\n\n${said}`), { 1: 'B' });
});

test('ticks go as a list that reads back', () => {
  const text = ticksText('Before release', ['Try it', 'Sign in']);
  assert.equal(text, 'I\'ve done these from “Before release”:\n- Try it\n- Sign in');
  assert.deepEqual(ticksSaid('Before release', ['Sign in', 'Other', 'Try it'], text), ['Sign in', 'Try it']);
  assert.deepEqual(ticksSaid('Another', ['Sign in'], text), []);
});

test('a reply is prose and blocks in order; one unknown, broken or left open stays text', () => {
  const parts = partsOf(`Hi.\n\n${fence('checklist', '[x] One')}\n\nThen this.`);
  assert.deepEqual(parts.map((p) => ('md' in p ? p.md : p.block.kind)), ['Hi.', 'checklist', 'Then this.']);
  assert.deepEqual(partsOf(fence('hologram', 'Some text')), [{ md: `${F}\nSome text\n${F}` }]);
  assert.deepEqual(partsOf(fence('chart', 'a: ten')), [{ md: `${F}\na: ten\n${F}` }]);
  const open = `Before\n\n${F}obs-checklist\n[x] One`;
  assert.deepEqual(partsOf(open), [{ md: open }]);
});

test('a block shown inside another fence is an example, not a block', () => {
  const text = `~~~~md\n${fence('checklist', '[x] One')}\n~~~~`;
  assert.deepEqual(partsOf(text), [{ md: text }]);
});

test('a form is under Needs you wherever it is written, and its lines are not decisions', () => {
  const loose = readCard(`Tell me these.\n\n${fence('form', FORM)}\n\nThen I'll go on.`);
  assert.equal(isCard(loose), true);
  assert.equal(asksYou(loose), true);
  assert.equal(loose.body, "Tell me these.\n\nThen I'll go on.");
  assert.deepEqual(partsOf(loose.asksNote).map((p) => p.block?.kind), ['form']);

  const under = readCard(`**Two things**\n\n**Needs you**\n1. Ship it?  A Yes · B No\n\n${fence('form', '2. Which name?\nName: [ ]')}`);
  assert.deepEqual(under.asks.map((a) => [a.n, a.text]), [[1, 'Ship it?']]);
  assert.deepEqual(partsOf(under.asksNote).map((p) => p.block?.title), ['2. Which name?']);
  // One that can't be read is text, and asks nothing.
  assert.equal(isCard(readCard(fence('form', 'nothing here'))), false);
});

test('a command fenced under a decision stays with it', () => {
  const c = readCard(`**X**\n\n**Needs you**\n1. Run this:\n   ${F}sh\n   2. ls\n   ${F}`);
  assert.deepEqual(c.asks.map((a) => a.text), [`Run this:\n${F}sh\n2. ls\n${F}`]);
});

test("a block's pictures are the reply's, with spaces in their names", () => {
  const c = readCard(`**Done**\n\nSee \`/tmp/x.png\`.\n\n${fence('shots', 'Before: /tmp/my a.png')}`);
  assert.deepEqual(c.images, ['/tmp/x.png', '/tmp/my a.png']);
});

test('a one-line summary has no fences', () => {
  assert.equal(withoutFences(fence('form', 'Invoice\nName: [ ]')).split('\n')[0], 'Invoice');
});

test('answers put in the reply box again change only their own lines', () => {
  const f = block('form', 'Deploy\nEnv: [ ]\nNote: [ ]');
  const say = (Env, Note = '') => formAnswers(f, { Env, Note });
  const first = withSaid('Hi', say('a'));
  assert.equal(first, `Hi\n\n${formText(f, { Env: 'a' })}`);
  assert.equal(withSaid(`${first}\nand do NOT ship yet\n- my own point`, say('b')), `Hi\n\n${formText(f, { Env: 'b' })}\nand do NOT ship yet\n- my own point`);
  const led = `See: ${formText(f, { Env: 'a' })}`;
  assert.equal(withSaid(led, say('b')), `See: ${formText(f, { Env: 'b' })}`);
  assert.deepEqual(formSaid(f, led), { Env: 'a', Note: '' });
  assert.equal(withSaid('', say('a')), formText(f, { Env: 'a' }));
});

test('ticks in the reply box come and go with their list', () => {
  const said = (...t) => ticksDone('L', t, ['One', 'Two']);
  const both = withSaid('Hi', said('One', 'Two'));
  assert.equal(both, "Hi\n\nI've done these from “L”:\n- One\n- Two");
  assert.equal(withSaid(`${both}\n\nBye`, said('Two')), "Hi\n\nI've done these from “L”:\n- Two\n\nBye");
  assert.equal(withSaid(`${both}\n\nBye`, said()), 'Hi\n\nBye');
  assert.equal(withSaid('Hi', said()), 'Hi');
});

test('two lists of one name read back both', () => {
  const text = `${ticksText('', ['One'])}\n\n${ticksText('', ['Two'])}`;
  assert.deepEqual(ticksSaid('', ['One', 'Two', 'Three'], text), ['One', 'Two']);
});

test('a column that says less than its option, or another symbol, picks nothing', () => {
  const pair = (a, b, x, y) => answersAsk(block('compare', `1. Which?\nA ${a}\n  Cost: 1\nB ${b}\n  Cost: 2`), { n: 1, options: [{ letter: 'A', label: x }, { letter: 'B', label: y }] });
  assert.equal(pair('C#', 'C++', 'C#', 'C++'), true);
  assert.equal(pair('C#', 'C++', 'C++', 'C#'), false);
  assert.equal(pair('+10%', '-10%', '-10%', '+10%'), false);
  assert.equal(pair('Delete', 'Keep', 'Delete nothing', 'Keep'), false);
  assert.equal(pair('Ship', 'Wait', 'Ship without tests', 'Wait'), false);
  assert.equal(pair('Ship', 'Wait', 'Ship, with tests', 'Ship, without tests'), false);
  assert.equal(block('compare', 'Same\n  Cost: 1\n**same**\n  Cost: 2'), null);
});

test("words are shown as written: HTML is words, and only a web address is a link", () => {
  assert.deepEqual(wordsOf('staging<!-- , then drop it --> <img src=x>'), [{ text: 'staging<!-- , then drop it --> <img src=x>' }]);
  for (const glob of ['Delete **/node_modules and dist/**', 'a**b**c', 'rm ** x **']) assert.deepEqual(wordsOf(glob), [{ text: glob }]);
  assert.deepEqual(wordsOf('Run `npm test` **now**'), [{ text: 'Run ' }, { text: 'npm test', as: 'code' }, { text: ' ' }, { text: 'now', as: 'bold' }]);
  assert.deepEqual(wordsOf('![x](https://e.com/a.png)', true), [{ text: '!' }, { text: 'x', href: 'https://e.com/a.png' }]);
  assert.deepEqual(wordsOf('[a](javascript:alert(1))', true), [{ text: '[a](javascript:alert(1))' }]);
  assert.deepEqual(wordsOf('[a](https://e.com)'), [{ text: '[a](https://e.com)' }]);
});

test('what is sent has nothing in it that the screen leaves out', () => {
  const f = block('form', `T\nBranch: [main${' '.repeat(150)}and\u200b more]\nTo: (a\u202eb) | c   d`);
  assert.deepEqual(f.fields.map((x) => [x.start, x.options]), [['main and more', undefined], ['ab', ['ab', 'c d']]]);
  assert.equal(block('checklist', '[ ] Run\u{e0041}   it').items[0].text, 'Run it');
});

test('a label that is a word every object knows is one like any other', () => {
  const names = ['constructor', 'toString', '__proto__', 'valueOf'];
  const f = block('form', `T\n${names.map((n) => `${n}: [ ]`).join('\n')}`);
  assert.equal(formText(f, {}), `My answers to “T”:\n${names.map((n) => `- ${n}: (left blank)`).join('\n')}`);
  const values = Object.fromEntries(names.map((n, i) => [n, String(i)]));
  assert.deepEqual(Object.entries(formSaid(f, formText(f, values))), Object.entries(values));
  const c = readCard(fence('checklist', names.map((n) => `[ ] ${n}`).join('\n')));
  assert.equal(heldText(askingIn(c), () => ({})), '');
});

test('a second form or list of the same name is text', () => {
  const two = `${fence('form', 'T\nA: [ ]')}\n\n${fence('form', 'T\nB: [ ]')}`;
  assert.deepEqual(partsOf(two).map((p) => p.block?.fields[0].label), ['A', undefined]);
  const c = readCard(`${fence('form', 'T\nA: [ ]')}\n\n**Details**\n${fence('form', 'T\nB: [ ]')}`);
  assert.equal(partsOf(c.asksNote).filter((p) => 'block' in p).length, 1);
  assert.match(c.asksNote, /B: \[ \]/);
});

test('what is sent has every form, or only what you touched, once', () => {
  const c = readCard(`**X**\n\n${fence('checklist', 'L\n[ ] One\n[ ] Two')}\n\n**Needs you**\n1. Ship?  A Yes · B No\n   ${F}obs-form\n   Q\n   A: [1]\n   ${F}\n\n**Details**\n${fence('form', 'R\nB: [ ]')}`);
  const asking = askingIn(c);
  assert.deepEqual(asking.map((a) => a.block.title), ['L', 'Q', 'R']);
  assert.deepEqual(c.asks[0].options.length, 2);
  const held = (raw) => (raw.startsWith('L') ? { Two: 'x' } : raw.includes('B:') ? { B: '2' } : {});
  const touched = "I've done these from “L”:\n- Two\n\nMy answers to “R”:\n- B: 2";
  assert.equal(heldText(asking, held), touched);
  assert.equal(heldText(asking, held, '', true), touched.replace('My answers', 'My answers to “Q”:\n- A: 1\n\nMy answers'));
  assert.equal(heldText(asking, held, `1 A\n\n${touched}`), '');
});

test('fences under Needs you that are not blocks leave its decisions alone', () => {
  const after = '\n1. Ship it?  A Yes · B No\n2. Tag it?  A Yes · B No';
  for (const lead of [`${F}npm test${F} fails on your Mac.`, `${F}${F}\n${F}sh\nls\n${F}\n${F}${F}`, `~~~\n${F}\nls\n${F}\n~~~`, `${F}obs-checklist\n[ ] never closed`])
    assert.deepEqual(readCard(`**X**\n\n**Needs you**\n${lead}${after}`).asks.map((a) => a.options.length), [2, 2], lead);
});

test('a hostile line takes no time', () => {
  const pad = (n) => ' '.repeat(n);
  const lines = [
    (n) => `${F}${pad(n)}\``,
    (n) => `${F}obs-form${pad(n)}x\``,
    (n) => `~~~${pad(n)}~`,
    (n) => '`'.repeat(n),
    (n) => `${'`'.repeat(n)}\u2028`,
    (n) => `x${pad(n)}y`,
    (n) => `[ ] a${pad(n)}b`,
    (n) => `A x${pad(n)}★ y`,
    (n) => `a: 1${pad(n)}2`,
    (n) => `Trait:${pad(n)}`,
    (n) => '['.repeat(n),
    (n) => '**'.repeat(n / 2),
    (n) => '- '.repeat(n / 2),
  ];
  // What was read before is kept: another line each time.
  let k = 0;
  const read = (line) => {
    const l = line + k++;
    partsOf(`obs-\n${l}`);
    wordsOf(l, true);
    for (const kind of ['compare', 'checklist', 'chart', 'shots', 'form']) partsOf(fence(kind, `T\n${l}\n  ${l}`));
  };
  for (const make of lines) readsEvenly(read, make, 100_000, `${make}`);
  // Each a line of its own, so fewer do.
  readsEvenly(read, (n) => `${'\n'.repeat(n)}x`, 8000, 'blank lines');
  readsEvenly((text) => readCard(text + k++), (n) => `**X**\n\n**Needs you**\n${`${F}obs-form\nA: [ ]\n`.repeat(n)}`, 8000, 'forms never closed');
});

test('options written after a form set in under their question are still its options', () => {
  const c = readCard(`**X**\n\n**Needs you**\n1. Ship it?\n   ${F}obs-form\n   Q\n   A: [1]\n   ${F}\n   A) Yes\n   B) No`);
  assert.deepEqual(c.asks.map((a) => a.options.map((o) => o.label)), [['Yes', 'No']]);
  assert.equal(askingIn(c).length, 1);
});

test('a line typed between two answers stays, and the answers stay one set', () => {
  const f = block('form', 'Deploy\nEnv: [ ]\nNote: [ ]');
  const typed = 'My answers to “Deploy”:\n- Env: a\nnot on Friday\n- Note: x';
  assert.deepEqual(formSaid(f, typed), { Env: 'a', Note: 'x' });
  const now = withSaid(typed, formAnswers(f, { Env: 'b', Note: 'y' }));
  assert.equal(now, `${formText(f, { Env: 'b', Note: 'y' })}\nnot on Friday`);
  assert.equal(formSaid(f, 'My answers to “Deploy”:\n- Env: a\n\n- Note: x'), null);
});

test('an answer put in the reply box leaves you in the form', () => {
  const f = block('form', 'Deploy\nEnv: [ ]\nNote: [ ]');
  const heard = [];
  const stop = onDraftAdded((id, focus) => heard.push([id, focus]));
  putSaid('quiet', formAnswers(f, { Env: 'a' }));
  addToDraft('quiet', '/tmp/a.txt');
  stop();
  assert.deepEqual(heard, [['quiet', false], ['quiet', true]]);
  assert.match(draftFor('quiet'), /- Env: a/);
});
