// What Home's card says about a question, and which picture is whose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapPictures, pagesIn } from '../src/nebula/home/pictures.ts';
import { goalOf, lastDecision, nextStep, recommendedIn, shownOf, whatChanged } from '../src/nebula/home/words.ts';
import { readCard } from '../src/nebula/replycard.ts';
import { changesText } from '../src/nebula/home/reply.ts';
import { draftStale, keepWritten, NO_ANSWER, staleIn, withPicks } from '../src/nebula/inboxAnswers.ts';
import { answersGiven } from '../src/nebula/openDecisions.ts';

const needs = (q) => `\n\n**Needs you**\n1. ${q}`;
const map = (text) => {
  const card = readCard(text);
  return mapPictures(card, card.asks[0]);
};

test("a picture named in an option's words is that option's", () => {
  const m = map(`**Two directions.**${needs('Which one?  A Editorial `/tmp/a.png` · B Minimal `/tmp/b.png`')}`);
  assert.deepEqual(m.by, { A: ['/tmp/a.png'], B: ['/tmp/b.png'] });
  assert.deepEqual(m.loose, []);
});

test("so is one on a line that starts with the option's letter", () => {
  for (const [a, b] of [
    ['A: `/tmp/x1.png`', 'B: `/tmp/x2.png`'],
    ['- **A · Editorial** `/tmp/x1.png`', '- **B · Minimal** `/tmp/x2.png`'],
    ['**Option A** – ![one](/tmp/x1.png)', '**Option B** – ![two](/tmp/x2.png)'],
  ])
    assert.deepEqual(map(`**Two directions.**\n\n${a}\n${b}${needs('Which one?  A Editorial · B Minimal')}`).by, { A: ['/tmp/x1.png'], B: ['/tmp/x2.png'] }, a);
});

test('pictures the reply only lists are nobody\'s, whatever their names or order suggest', () => {
  const m = map(`**Two directions.**\n\n\`/tmp/home-a.png\`\n\`/tmp/home-b.png\`${needs('Which one?  A Editorial · B Minimal')}`);
  assert.deepEqual(m.by, {});
  assert.deepEqual(m.loose, ['/tmp/home-a.png', '/tmp/home-b.png']);
});

test('one two options claim, or on a letter that is no option, is nobody\'s', () => {
  const m = map(`**Look.**\n\nA: \`/tmp/x.png\`\nB: \`/tmp/x.png\`\nC: \`/tmp/c.png\`${needs('Which one?  A Editorial · B Minimal')}`);
  assert.deepEqual(m.by, {});
  assert.deepEqual(m.loose, ['/tmp/x.png', '/tmp/c.png']);
});

test('with two questions, "B:" on its own could be either\'s', () => {
  const card = readCard('**Look.**\n\nB: `/tmp/b.png`\n\n**Needs you**\n1. Home?  A x · B y\n2. Footer?  A x · B y');
  assert.deepEqual(mapPictures(card, card.asks[0]).by, {});
});

test('a sentence that starts with "A" is not option A', () => {
  assert.deepEqual(map(`**Look.**\n\nA picture of it: \`/tmp/x.png\`${needs('Which one?  A one · B two')}`).by, {});
});

test('pages an option names are its own to open', () => {
  assert.deepEqual(pagesIn('see `/tmp/a.html` and [b](docs/b.html), not https://x.dev/c.html'), ['/tmp/a.html', 'docs/b.html']);
  assert.deepEqual(map(`**Look.**\n\nA: \`/tmp/a.html\`\nB: \`/tmp/b.html\`${needs('Which one?  A one · B two')}`).pages, { A: ['/tmp/a.html'], B: ['/tmp/b.html'] });
});

test('the goal is the one the reply names, else what you asked', () => {
  const card = readCard(`**Done.**\n\n**Goal:** Show the work first${needs('Which?  A x · B y')}`);
  assert.deepEqual(goalOf(card, 'redo it'), { label: 'Goal', text: 'Show the work first' });
  assert.deepEqual(goalOf(readCard('**Done.**'), 'redo **it**'), { label: 'You asked', text: 'redo it' });
  assert.equal(goalOf(null, ''), null);
});

const say = (...lines) => lines.map(([kind, text], i) => ({ n: i, kind, text }));
test('the next step is one a reply names, unless you asked for something since', () => {
  const step = ['claude', '**Built.**\n\nNext step: test dragging across the edge'];
  assert.deepEqual(nextStep(say(['you', 'build it'], step), []), { label: 'Next step', text: 'test dragging across the edge' });
  assert.deepEqual(nextStep(say(step, ['you', 'now the footer']), []), { label: 'You last asked', text: 'now the footer' });
  assert.deepEqual(nextStep([], ['older', 'newest']), { label: 'You last asked', text: 'newest' });
  assert.equal(nextStep([], []), null);
  // An answer isn't a request.
  const asked = say(['you', 'simplify the footer'], ['claude', `**Look.**${needs('Which?  A x · B y')}`], ['you', '1 A']);
  assert.deepEqual(nextStep(asked, []), { label: 'You last asked', text: 'simplify the footer' });
  assert.deepEqual(nextStep([], ['simplify it', '1 A']), { label: 'You last asked', text: 'simplify it' });
});

test('the last decision is said in its own words', () => {
  const e = say(['you', 'go'], ['claude', `**Look.**${needs('Serif or sans?  A Serif · B Sans')}`], ['you', '1 B'], ['claude', `**Next.**${needs('Which?  A x · B y')}`]);
  assert.deepEqual(lastDecision(e, 3), { question: 'Serif or sans?', answer: 'Sans' });
  assert.equal(lastDecision(e, 1), null);
});

test('what it recommends is said, not picked', () => {
  const card = readCard(`**Done.**${needs('Which?  A one · **B two**')}`);
  assert.equal(recommendedIn(card, card.asks[0]), 'B');
});

test('what changed since you looked is listed', () => {
  const shown = (q, n = 1, pics) => shownOf('x', n, readCard(`**Done.**${needs(q)}`), pics);
  const was = shown('Which homepage?  A Editorial · B Minimal', 1, { '/tmp/b.png': 5 });
  assert.deepEqual(whatChanged(was, was), []);
  assert.deepEqual(whatChanged(was, shown('Which homepage?  A Editorial · B Dense', 2)), ['Option B is now “Dense”. It was “Minimal”']);
  assert.deepEqual(whatChanged(was, shown('Which hero?  A Editorial · B Minimal · C Bold', 2)), ['The question now reads “Which hero?”. It was “Which homepage?”', 'Option C is new: “Bold”']);
  assert.deepEqual(whatChanged(was, shown('Which homepage?  A Editorial · B Minimal', 1, { '/tmp/b.png': 6 })), ['b.png was redrawn']);
  assert.match(whatChanged(was, shown('Which homepage?  A Editorial · B Minimal', 2))[0], /replied again/);
});

test('asking for changes declines every decision and approves nothing', () => {
  const reply = `**Look.**${needs('Which?  A x · B y')}`;
  const text = changesText(readCard(reply), 'B is close, but the hero is too tall');
  assert.match(text, /^1: decline\n\nNone of these yet, and nothing here is approved\./);
  assert.ok(text.endsWith('What to change: B is close, but the hero is too tall'));
  const e = say(['you', 'go'], ['claude', reply], ['you', text]);
  assert.deepEqual(answersGiven(e), { 1: { 1: 'decline' } });
});

test('a written answer outlives its question changing: it waits in the box as words for an earlier one', () => {
  const card = readCard('**Done.**\n\n**Needs you**\n1. Which one?  A Left · B Right\n2. What should it say?\n\n**🟠 Keep open:** waiting.');
  const a = withPicks({ ...NO_ANSWER, draft: 'and soon' }, card, 5, { 1: 'B', 2: 'Welcome back' });
  assert.deepEqual(staleIn(card, 5, a), []);
  const later = keepWritten(a, staleIn(card, 7, a));
  assert.deepEqual(later.picks, {});
  assert.equal(later.draft, 'and soon\nWelcome back');
  assert.equal(draftStale(card, 7, later), true);
  // Letters alone leave nothing behind, and nothing stale changes nothing.
  assert.equal(keepWritten(withPicks(NO_ANSWER, card, 5, { 1: 'B' }), [1]).draft, '');
  assert.equal(keepWritten(a, []), a);
});
