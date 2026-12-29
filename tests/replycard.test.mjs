import test from 'node:test';
import assert from 'node:assert/strict';
import { noteAround, withoutPicks } from '../src/nebula/replyPicks.ts';
import { answerText, isCard, pointerText, readAsk, readCard, readChips, replyQuote, suggested } from '../src/nebula/replycard.ts';
import { readsEvenly } from './support/speed.mjs';

const reply = `**Yes. The Read view already exists, so cards are a small step.**

✅ Read view exists · 🟠 nothing renders a card yet · ⚪ Codex only for now

Screenshot: \`/tmp/shots/reader-after.png\`

**What it would take:** teach the Reader the pattern.

**Needs you**
1. Where should the card show?  A above the terminal · B inside Read only · C both
2. Should decision buttons send right away?  A send on tap · B fill the reply box

I'd pick **1A, 2B**.

**Details**
- The data side is done.
- \`transcript.ts\` already has it.`;

test('a card reply reads as its parts', () => {
  const c = readCard(reply);
  assert.equal(c.headline, 'Yes. The Read view already exists, so cards are a small step.');
  assert.deepEqual(c.chips, [
    { tone: 'done', text: 'Read view exists' },
    { tone: 'wait', text: 'nothing renders a card yet' },
    { tone: 'idle', text: 'Codex only for now' },
  ]);
  assert.match(c.body, /^Screenshot:/);
  assert.match(c.body, /What it would take/);
  assert.equal(c.asks.length, 2);
  assert.deepEqual(c.asks[0], {
    n: 1,
    text: 'Where should the card show?',
    options: [
      { letter: 'A', label: 'above the terminal' },
      { letter: 'B', label: 'inside Read only' },
      { letter: 'C', label: 'both' },
    ],
  });
  assert.equal(c.asksNote, "I'd pick **1A, 2B**.");
  assert.match(c.details, /^- The data side is done\./);
  assert.deepEqual(c.images, ['/tmp/shots/reader-after.png']);
  assert.deepEqual(c.videos, []);
  assert.ok(isCard(c));
});

test('a card names its videos, spaces and all when in backticks', () => {
  const c = readCard(
    '**The cut is open.**\n\nWatch: `/Users/me/Movies/Shiver shroom - side by side.mp4` (17 seconds)\n\nAlso /tmp/raw.MOV and `/tmp/notes.txt`.',
  );
  assert.deepEqual(c.videos, ['/Users/me/Movies/Shiver shroom - side by side.mp4', '/tmp/raw.MOV']);
});

test('a plain reply stays prose', () => {
  const text = 'Sync applied every update with `Promise.all`, so they **raced**.\n\n- Updates apply in order';
  const c = readCard(text);
  assert.equal(c.headline, null);
  assert.deepEqual(c.chips, []);
  assert.equal(c.body, text);
  assert.equal(isCard(c), false);
});

test('a bold opening that is only part of the line is not a headline', () => {
  assert.equal(readCard('**Note:** this is prose.').headline, null);
  assert.equal(readCard('**One** and **two**').headline, null);
});

test('a status line needs a dot on every part', () => {
  assert.equal(readChips('✅ done · and something else'), null);
  assert.deepEqual(readChips('🔴 broken'), [{ tone: 'bad', text: 'broken' }]);
});

test('options are read from the first A that starts a run of them', () => {
  assert.deepEqual(readAsk(3, 'Is A the right name?  A yes · B no'), {
    n: 3,
    text: 'Is A the right name?',
    options: [
      { letter: 'A', label: 'yes' },
      { letter: 'B', label: 'no' },
    ],
  });
  assert.deepEqual(readAsk(1, 'Ship it today?').options, []);
  assert.deepEqual(readAsk(1, 'Pick one  A this · C that').options, []);
});

test('a Needs you heading inside code is not a section', () => {
  const c = readCard('Here:\n\n```md\n**Needs you**\n1. x  A a · B b\n```');
  assert.equal(c.asks.length, 0);
});

test('answers go first, then what you typed', () => {
  assert.equal(answerText({ 2: 'B', 1: 'A' }, ''), '1 A, 2 B');
  assert.equal(answerText({ 1: 'A' }, 'and push it'), '1 A. and push it');
  assert.equal(answerText({}, ' hi '), 'hi');
  assert.equal(answerText({ 1: '' }, ''), '');
});

test('a reply is named by its opening words', () => {
  assert.equal(replyQuote('\n**Yes. It works.**\n\nmore'), 'Yes. It works.');
  assert.equal(replyQuote('- `a` item'), 'a item');
  assert.equal(replyQuote('x'.repeat(100), 10), 'xxxxxxxxx…');
});

test('pointing at a reply says which, how it looked, then the note', () => {
  assert.equal(
    pointerText('Yes. It works.', '/m/shot.png', ' options wrap oddly '),
    'About your reply that starts "Yes. It works." (how the Read view showed it: /m/shot.png)\n\noptions wrap oddly',
  );
  assert.equal(pointerText('Hi', null, ''), 'About your reply that starts "Hi"');
});

test('options read however a reply letters them', () => {
  const opts = (line) => readAsk(1, line).options.map((o) => `${o.letter}=${o.label}`);
  assert.deepEqual(opts('Ship today?  A: today · B: Monday'), ['A=today', 'B=Monday']);
  assert.deepEqual(opts('Update it?  A · yes  ·  B · not now'), ['A=yes', 'B=not now']);
  assert.deepEqual(opts('Remove them? **A** remove · **B** leave them'), ['A=remove', 'B=leave them']);
  assert.deepEqual(opts('Which phone? A) iPhone · B) Android'), ['A=iPhone', 'B=Android']);
});

test('decisions read as bullets, in bold, and with options on their own lines', () => {
  const card = readCard(`**Done.**

**Needs you (optional)**
- **Restart the Git plugin.** Obsidian still runs the old settings.
- **1. Vault on your phone?**
  - A: Obsidian Sync, the paid option
  - **B (free):** iCloud
  - C: Mac only
- **2. Keep the backup?** A: keep it · B: remove it
3. Send the draft yourself when you're ready.

**Details**
- More.`);
  assert.deepEqual(card.asks.map((a) => [a.n, a.text, a.options.map((o) => `${o.letter}=${o.label}`)]), [
    [1, 'Vault on your phone?', ['A=Obsidian Sync, the paid option', 'B=(free) iCloud', 'C=Mac only']],
    [2, 'Keep the backup?', ['A=keep it', 'B=remove it']],
    [3, "Send the draft yourself when you're ready.", []],
  ]);
  assert.match(card.asksNote, /Restart the Git plugin/);
});

test('a lone option line, or prose starting with a capital, is not a choice', () => {
  const card = readCard(`**Needs you**
1. Try it once.
   A lot depends on the first run.
2. Pick one?
   - A: this`);
  assert.deepEqual(card.asks.map((a) => a.options.length), [0, 0]);
  assert.equal(card.asks[1].text, 'Pick one?\n   - A: this');
});

test('a Needs you line can say it inline', () => {
  const card = readCard(`**Done.**

**Needs you:** nothing tonight.`);
  assert.equal(card.asksNote, 'nothing tonight.');
  assert.equal(card.body, '');
});

test('a message that opens with answers says which', async () => {
  const { answersIn } = await import('../src/nebula/replycard.ts');
  assert.deepEqual(answersIn('1 A, 2 B. Also rename it'), { 1: 'A', 2: 'B' });
  assert.deepEqual(answersIn('2A'), { 2: 'A' });
  assert.deepEqual(answersIn('3D printing next?'), {});
  assert.deepEqual(answersIn('ship it'), {});
});

test('round 2: asides inline, bare bulleted options, bare section words, dictated answers', async () => {
  const { answersIn } = await import('../src/nebula/replycard.ts');
  const opts = (line) => readAsk(1, line).options.map((o) => `${o.letter}=${o.label}`);
  assert.deepEqual(opts('Ship? **A (recommended):** today · **B:** Monday'), ['A=(recommended) today', 'B=Monday']);
  const bul = readCard(`**Needs you**
1. Ship today?
   - A today
   - B Monday
2. Rename it?
   - A rename`);
  assert.deepEqual(bul.asks.map((a) => a.options.map((o) => o.label)), [['today', 'Monday'], []]);
  assert.equal(bul.asks[1].text, 'Rename it?\n   - A rename');
  const prose = readCard('Some text\nDetails\nmore');
  assert.equal(prose.details, null);
  assert.deepEqual(answersIn('1a 2b'), { 1: 'A', 2: 'B' });
  assert.deepEqual(answersIn('1: A and 2: B'), { 1: 'A', 2: 'B' });
  assert.deepEqual(answersIn('1 A, 2 B'), { 1: 'A', 2: 'B' });
});

test('round 3: answers read in linear time, with trailing words after two or more', async () => {
  const { answersIn } = await import('../src/nebula/replycard.ts');
  assert.deepEqual(answersIn('1 A, 2 B thanks'), { 1: 'A', 2: 'B' });
  assert.deepEqual(answersIn('1A 2B also do X'), { 1: 'A', 2: 'B' });
  assert.deepEqual(answersIn('2 B thanks'), {});
  assert.deepEqual(answersIn('5 a.m. works'), {});
  readsEvenly(answersIn, (n) => '1 a '.repeat(n) + 'x y', 4000);
  // A card read before is kept: another text each time.
  let k = 0;
  const read = (text) => readCard(text + k++);
  readsEvenly(read, (n) => 'Details' + ' '.repeat(n) + 'x', 40_000, 'a heading');
  readsEvenly(read, (n) => `**X**\n\n✅ done${' '.repeat(n)}x`, 40_000, 'a status line');
  readsEvenly(read, (n) => `**X**\n\n**Needs you**\n1. Ship${' '.repeat(n)}it?  A yes · B no`, 40_000, 'a question');
  readsEvenly(read, (n) => `**X**\n\n**Needs you**\n1. Ship${' '.repeat(n)}it?  A · B · C`, 40_000, 'letters alone');
});

test('a card offers the answers it recommends', async () => {
  const { suggested } = await import('../src/nebula/replycard.ts');
  assert.deepEqual(suggested(readCard(reply)), { 1: 'A', 2: 'B' });
  assert.deepEqual(
    suggested(readCard(`**Needs you**
1. Ship?
   - **A (recommended):** today
   - B: Monday`)),
    { 1: 'A' },
  );
  // A reason inside the brackets, and options on the line under the question.
  assert.deepEqual(
    suggested(readCard(`**Needs you**
1. **Ship when?** It waits on review.
   A today (recommended; review is done) · B Monday
2. **Name?**
   A Nova · B Atlas (recommended, it's shorter)`)),
    { 1: 'A', 2: 'B' },
  );
  assert.deepEqual(suggested(readCard(`**Needs you**
1. Ship?  A today · B Monday (not recommended)`)), {});
  assert.deepEqual(suggested(readCard(`**Needs you**
1. Ship?  A today · B Monday`)), {});
  // A pick naming an option the card doesn't have is no suggestion.
  assert.deepEqual(suggested(readCard(`**Needs you**
1. Ship?  A today · B Monday

I'd pick 1C.`)), {});
});

test('a reply closes with a verdict, taken out of the card', async () => {
  const { readVerdict } = await import('../src/nebula/replycard.ts');
  assert.deepEqual(readVerdict('Done.\n\n**✅ Safe to close.** #64 is in review; memory has it'), { tone: 'done', text: 'Safe to close. #64 is in review; memory has it' });
  assert.deepEqual(readVerdict('**🟠 Keep open:** waiting on your answer to 1'), { tone: 'wait', text: 'Keep open: waiting on your answer to 1' });
  assert.deepEqual(readVerdict("- 🔴 Do not close: uncommitted work on main\n"), { tone: 'bad', text: 'Do not close: uncommitted work on main' });
  assert.deepEqual(readVerdict('**✅ Safe to close**'), { tone: 'done', text: 'Safe to close' });
  assert.equal(readVerdict('✅ Tests pass · 🟠 Not committed'), null);
  // The last line counts: a quoted rule earlier doesn't.
  assert.equal(readVerdict('✅ Safe to close, it said.\n\n**🔴 Don\'t close:** unpushed').tone, 'bad');
  assert.equal(readVerdict('✅ Safe to close\n\nmore after'), null);
  // Bold or plain, with or without a period or a reason.
  for (const end of ['**✅ Safe to close.**', '**✅ Safe to close**', '✅ Safe to close', '✅ Safe to close.', '✅ Safe to close. Nothing left here.'])
    assert.equal(readVerdict(`Sent the email.\n\n${end}\n`)?.tone, 'done', end);
  // Later in its line, too.
  assert.deepEqual(readVerdict('**Nothing changed. ✅ Safe to close**'), { tone: 'done', text: 'Safe to close' });
  // A task's DONE report or ASK LEAD line after it isn't the reply's end.
  assert.equal(readVerdict('Fixed.\n\n**✅ Safe to close.**\n\nDONE done: fixed it | evidence: #12 | blockers: none').tone, 'done');
  assert.equal(readVerdict('Fixed.\n✅ Safe to close\n`DONE done: fixed it`').tone, 'done');
  assert.equal(readVerdict('Stuck.\n🟠 Keep open: waiting on the lead\nASK LEAD: which port?').tone, 'wait');
  assert.equal(readVerdict('DONE done: fixed it'), null);
  const card = readCard(`**Shipped.**

**Details**
- Merged.

**✅ Safe to close.**`);
  assert.deepEqual(card.verdict, { tone: 'done', text: 'Safe to close.' });
  assert.equal(card.details, '- Merged.');
});

const decisions = `9. ✅ **On my way looked already on:** her screenshot shows the bug fixed yesterday.

**Decisions**
2. Sticker button? A make "Stick something on" a real button · B that, plus tapping empty space opens the stickers
3. Vibes? A they only dress the pets · B leave as is

I'm also saving her feedback to the vault.

🟠 Keep open: waiting on 2 to 3 (1 I'll do either way).`;

test('a Decisions heading reads like Needs you', () => {
  const c = readCard(decisions);
  assert.deepEqual(c.asks.map((a) => [a.n, a.text, a.options.length]), [
    [2, 'Sticker button?', 2],
    [3, 'Vibes?', 2],
  ]);
  assert.equal(c.asksNote, "I'm also saving her feedback to the vault.");
});

test('the close verdict comes off the end as its own part', () => {
  const c = readCard(decisions);
  assert.deepEqual(c.verdict, { tone: 'wait', text: "Keep open: waiting on 2 to 3 (1 I'll do either way)." });
  assert.doesNotMatch(c.asksNote, /Keep open/);
  assert.deepEqual(readCard('Done.\n\n**✅ Safe to close.**').verdict, { tone: 'done', text: 'Safe to close.' });
  assert.deepEqual(readCard('x\n\n🔴 **Don\'t close:** unpushed').verdict, { tone: 'bad', text: "Don't close: unpushed" });
  assert.ok(isCard(readCard('Done.\n\n✅ Safe to close')));
  // Only on the last line, and not a reply that's nothing else.
  assert.equal(readCard('✅ Safe to close').verdict, null);
  assert.equal(readCard('✅ Safe to close\n\nmore after').verdict, null);
});

test('decisions run together on one line split back apart', () => {
  const c = readCard('**Decisions** 2. Sticker? A real button · B tap space 3. Vibes? A pets only · B leave 4. New chill? A shorter · B trim');
  assert.deepEqual(c.asks.map((a) => [a.n, a.text, a.options.map((o) => o.label)]), [
    [2, 'Sticker?', ['real button', 'tap space']],
    [3, 'Vibes?', ['pets only', 'leave']],
    [4, 'New chill?', ['shorter', 'trim']],
  ]);
  // A number inside a question that isn't the next decision stays put.
  const one = readCard('**Needs you**\n1. Keep it under 2. Then what?  A yes · B no');
  assert.equal(one.asks.length, 1);
  assert.equal(one.asks[0].text, 'Keep it under 2. Then what?');
});

test('answers typed into the box light up the card they answer', async () => {
  const { typedAnswers } = await import('../src/nebula/replycard.ts');
  const c = readCard(reply);
  assert.deepEqual(typedAnswers(c, '1 b, 2 a'), { picks: { 1: 'B', 2: 'A' }, rest: '' });
  assert.deepEqual(typedAnswers(c, '1 B, 2 A. Also rename it'), { picks: { 1: 'B', 2: 'A' }, rest: 'Also rename it' });
  // Still typing the second one.
  assert.deepEqual(typedAnswers(c, '1 b, 2').picks, { 1: 'B' });
  // An option the card doesn't have, or no card: just text.
  assert.deepEqual(typedAnswers(c, '1 Z').picks, {});
  assert.deepEqual(typedAnswers(null, '1 A').picks, {});
  assert.deepEqual(typedAnswers(c, '3D printing').picks, {});
});

const otherReply = `**Next.**

**Needs you**
1. Which colour?  A red · B blue
2. Which font?  A serif · B sans

🟠 Keep open: waiting on you`;

test('decisions an earlier reply asked and you never answered stay open', async () => {
  const { openDecisions } = await import('../src/nebula/openDecisions.ts');
  const entries = [
    { n: 0, kind: 'you', text: 'go' },
    { n: 1, kind: 'claude', text: reply },
    { n: 2, kind: 'you', text: '2 B' },
    { n: 3, kind: 'claude', text: otherReply },
    { n: 4, kind: 'you', text: 'thanks, carry on' },
    { n: 5, kind: 'claude', text: '**Done.**\n\n**Needs you**\n1. Merge?  A yes · B no' },
  ];
  const open = openDecisions(entries, 5);
  assert.deepEqual(open.map((o) => [o.entry, o.asks.map((a) => a.n)]), [[1, [1]], [3, [1, 2]]]);
  assert.equal(open[0].quote, 'Yes. The Read view already exists, so cards are a small step.');
  // Asked again on the latest card, they live there instead.
  assert.deepEqual(openDecisions([...entries.slice(0, 5), { n: 5, kind: 'claude', text: reply }], 5).map((o) => o.entry), [3]);
});

test('answering an earlier decision from the tray closes it', async () => {
  const { openDecisions } = await import('../src/nebula/openDecisions.ts');
  const quote = 'Yes. The Read view already exists, so cards are a small step.';
  const entries = [
    { n: 1, kind: 'claude', text: reply },
    { n: 2, kind: 'you', text: 'carry on' },
    { n: 3, kind: 'claude', text: 'ok' },
    { n: 4, kind: 'you', text: `About your reply that starts "${quote}": 1 A\nAbout your reply that starts "${quote}": 2 B` },
  ];
  assert.deepEqual(openDecisions(entries.slice(0, 3), -1).length, 1);
  assert.deepEqual(openDecisions(entries, -1), []);
});

test('catching up puts away the decisions before it', async () => {
  const { CATCH_UP } = await import('../src/nebula/replycard.ts');
const { openDecisions } = await import('../src/nebula/openDecisions.ts');
  const entries = [
    { n: 1, kind: 'claude', text: reply },
    { n: 2, kind: 'you', text: 'carry on' },
    { n: 3, kind: 'claude', text: otherReply },
    { n: 4, kind: 'you', text: CATCH_UP },
    { n: 5, kind: 'claude', text: reply },
    { n: 6, kind: 'you', text: 'thanks' },
    { n: 7, kind: 'claude', text: 'ok' },
  ];
  assert.equal(openDecisions(entries.slice(0, 3), -1).length, 1);
  assert.deepEqual(openDecisions(entries.slice(0, 5), 5), []);
  assert.deepEqual(openDecisions(entries, 7).map((o) => o.entry), [5]);
});

test('a passage you select is quoted ahead of what you say about it', async () => {
  const { passageText } = await import('../src/nebula/replyPassage.ts');
  assert.equal(passageText(' two\nlines ', 'why?'), 'About this part of your reply:\n> two\n> lines\n\nwhy?');
  assert.equal(passageText('abcdef', 'x', 4), 'About this part of your reply:\n> abc…\n\nx');
  const { cutPassage } = await import('../src/nebula/replyPassage.ts');
  assert.deepEqual(cutPassage(' abcd ', 4), { sent: 'abcd', rest: '' });
  assert.deepEqual(cutPassage('abcdef', 4), { sent: 'abc…', rest: 'def' });
});

test('an answer written in for "Other…" goes on its own line', () => {
  assert.equal(answerText({ 1: 'A', 2: 'use a mutex' }, ''), '1 A\n2: use a mutex');
  assert.equal(answerText({ 2: 'later' }, 'thanks'), '2: later\n\nthanks');
  assert.equal(answerText({ 1: 'A', 2: 'B' }, 'go'), '1 A, 2 B. go');
});

test('each turn in the outline takes the tone its last reply ended on', async () => {
  const { turnsOf } = await import('../src/nebula/replyPassage.ts');
  const entries = [
    { n: 0, kind: 'you', text: '**fix** the build' },
    { n: 1, kind: 'claude', text: 'Looking.' },
    { n: 2, kind: 'claude', text: '**Fixed.**\n\n✅ Tests pass · 🟠 Not pushed' },
    { n: 3, kind: 'you', text: 'push it' },
    { n: 4, kind: 'claude', text: '**Pushed.**\n\n✅ done\n\n✅ Safe to close' },
    { n: 5, kind: 'you', text: 'thanks' },
  ];
  assert.deepEqual(turnsOf(entries), [
    { n: 0, prompt: 'fix the build', tone: 'wait' },
    { n: 3, prompt: 'push it', tone: 'done' },
    { n: 5, prompt: 'thanks', tone: null },
  ]);
});

test('two pictures read as before and after when the reply says which', async () => {
  const { beforeAfter } = await import('../src/nebula/replyImages.ts');
  assert.deepEqual(beforeAfter(['/s/after.png', '/s/before.png'], ''), ['/s/before.png', '/s/after.png']);
  assert.deepEqual(beforeAfter(['/s/a.png', '/s/b.png'], 'Before: `/s/a.png`\nAfter: `/s/b.png`'), ['/s/a.png', '/s/b.png']);
  assert.equal(beforeAfter(['/s/a.png', '/s/b.png'], 'two shots'), null);
  assert.equal(beforeAfter(['/s/before.png'], ''), null);
});

test('a reply saved as a note is named after its headline and says where it came from', async () => {
  const { noteFor } = await import('../src/nebula/replyNote.ts');
  const n = noteFor(reply, { thread: 'Card "replies"', project: 'observatory', date: '2026-10-25' });
  assert.equal(n.name, 'Yes. The Read view already exists, so cards are a small step');
  assert.match(n.body, /^---\ntags: \[observatory\]\nthread: "Card \\"replies\\""\nproject: "observatory"\nsaved: 2026-10-25\n---\n\n\*\*Yes\./);
  assert.equal(noteFor('Plain `answer`: here.', { thread: 't', project: 'p', date: 'd' }).name, 'Plain answer: here');
});

test('a thread waits on you when its latest reply asks and you have not answered', async () => {
  const { pendingCard } = await import('../src/nebula/openDecisions.ts');
  const asked = [
    { n: 0, kind: 'you', text: 'go' },
    { n: 1, kind: 'claude', text: reply },
    { n: 2, kind: 'steps', text: '' },
  ];
  assert.equal(pendingCard(asked)?.n, 1);
  assert.equal(pendingCard([...asked, { n: 3, kind: 'you', text: '1 A' }]), null);
  assert.equal(pendingCard([...asked, { n: 3, kind: 'claude', text: 'Done.' }]), null);
  assert.equal(pendingCard([]), null);
  assert.equal(pendingCard(asked)?.asked, 'go');
});

test('Decisions also lists a Needs you without options, and decisions left open while the thread stays open', async () => {
  const { pendingCard } = await import('../src/nebula/openDecisions.ts');
  const note = '**Built it.**\n\n**Needs you**\nRun `npm run dev` and look at the header.';
  assert.equal(pendingCard([{ n: 0, kind: 'you', text: 'go' }, { n: 1, kind: 'claude', text: note }])?.card.asksNote.includes('npm run dev'), true);
  const earlier = [
    { n: 0, kind: 'claude', text: '**Needs you**\n1. Queue or lock?  A queue · B lock' },
    { n: 1, kind: 'you', text: 'look at the tests first' },
  ];
  const open = pendingCard([...earlier, { n: 2, kind: 'claude', text: 'Tests read.\n\n**🟠 Keep open:** waiting on 1.' }]);
  assert.deepEqual(open?.earlier.map((d) => d.entry), [0]);
  assert.equal(open?.asked, 'look at the tests first');
  assert.equal(pendingCard([...earlier, { n: 2, kind: 'claude', text: 'Done.\n\n**✅ Safe to close.**' }]), null);
  assert.equal(pendingCard([...earlier, { n: 2, kind: 'claude', text: 'Done.' }]), null);
});

test('Decisions skips a Needs you that says nothing, earlier asks on a safe-to-close card, and answer-only messages as what you asked', async () => {
  const { pendingCard } = await import('../src/nebula/openDecisions.ts');
  const { emptyNote } = await import('../src/nebula/replycard.ts');
  assert.equal(emptyNote('Nothing yet, but confirm the API key'), false);
  for (const note of ['Nothing.', '- None', 'n/a']) {
    assert.equal(pendingCard([{ n: 0, kind: 'you', text: 'go' }, { n: 1, kind: 'claude', text: `**Done.**\n\n**Needs you**\n${note}` }]), null, note);
  }
  const asks = '**Needs you**\n1. Ship?  A yes · B no';
  const entries = [
    { n: 0, kind: 'you', text: 'fix the header' },
    { n: 1, kind: 'claude', text: '**Needs you**\n1. Queue or lock?  A queue · B lock' },
    { n: 2, kind: 'you', text: 'About your reply that starts "x": 2 B\n\n1 A, 3 B' },
  ];
  const safe = pendingCard([...entries, { n: 3, kind: 'claude', text: `${asks}\n\n**✅ Safe to close.**` }]);
  assert.deepEqual(safe?.earlier, []);
  assert.equal(safe?.asked, 'fix the header');
});

test('Decisions skips a reply that only says to wait while its work runs elsewhere (moment 2026-11-13)', async () => {
  const { pendingCard } = await import('../src/nebula/openDecisions.ts');
  const go = { n: 0, kind: 'you', text: '1 A' };
  // The start command it asked you to paste: still waiting on you.
  const start = [
    '**The round-four brief is pushed and ready for you to start on `pc`.**',
    '',
    '🟠 waiting on you to start the run · 🟠 preview server running',
    '',
    '**Needs you**',
    'Paste this to start it:',
    '```',
    "! ssh pc 'systemd-run --user run-build.sh'",
    '```',
    '',
    "🔴 Don't close: the run hasn't started, and the preview server is still running.",
  ].join('\n');
  assert.equal(pendingCard([go, { n: 1, kind: 'claude', text: start }])?.n, 1);
  // Started: nothing until it finishes, and the verdict says it's running.
  const running = [
    '**Round four is running on `pc`.**',
    '',
    '🟠 run in progress · 🟠 preview server running',
    '',
    '**Needs you**',
    "- Nothing until it finishes. I'm watching the run and will pick it up when it ends: check the draft PR, serve the build and tell you what to look at.",
    '',
    '**Details**',
    "- **Progress:** `ssh pc 'tail -f ~/hoam-demo-build-4.log'`.",
    '',
    "🟠 Keep open: round four is running, and the critique notes aren't committed yet.",
  ].join('\n');
  const after = [go, { n: 1, kind: 'claude', text: start }, { n: 2, kind: 'steps', text: '' }, { n: 3, kind: 'claude', text: running }];
  assert.equal(pendingCard(after), null);
  const keepOpen = (note, verdict) => pendingCard([go, { n: 1, kind: 'claude', text: `**Started.**\n\n**Needs you**\n${note}\n\n🟠 Keep open: ${verdict}` }]);
  assert.equal(keepOpen('Nothing yet.', 'the critique is running'), null);
  // Something to do after all, or no running work to wait on: still asks.
  assert.equal(keepOpen('Nothing yet, but confirm the API key.', 'the build is running')?.n, 1);
  assert.equal(keepOpen("Nothing until you've tried it on your phone.", 'waiting on your try')?.n, 1);
  assert.equal(keepOpen('Paste the start command.', 'the preview server is running')?.n, 1);
});

test('answers written in, or given in the tray alongside taps, count as answered', async () => {
  const { answersSaid } = await import('../src/nebula/replycard.ts');
const { openDecisions } = await import('../src/nebula/openDecisions.ts');
  assert.deepEqual(answersSaid('1 A\n2: keep it for a week'), { 1: 'A', 2: 'keep it for a week' });
  const quote = 'Yes. The Read view already exists, so cards are a small step.';
  const entries = [
    { n: 1, kind: 'claude', text: reply },
    { n: 2, kind: 'you', text: answerText({ 2: 'later' }, '') + '\n1: keep it' },
    { n: 3, kind: 'claude', text: reply },
    { n: 4, kind: 'you', text: answerText({ 1: 'A' }, `About your reply that starts "${quote}": 2 B`) },
  ];
  assert.equal(entries[3].text, `1 A\n\nAbout your reply that starts "${quote}": 2 B`);
  assert.deepEqual(openDecisions(entries, -1).map((o) => [o.entry, o.asks.map((a) => a.n)]), [[3, [2]]]);
});

test('letters alone take their labels from the lines that spelled them out', () => {
  const c = readCard(`**Two lines to choose from.**

- A "From sneakers to snowboards." Specific, and people scroll.
- B Shoes and boards. Spells out more.

**Decision**
6. The line?  A · B · or your own words, and I'll tighten them`);
  assert.deepEqual(c.asks, [
    {
      n: 6,
      text: "The line? Or your own words, and I'll tighten them",
      options: [
        { letter: 'A', label: '"From sneakers to snowboards."' },
        { letter: 'B', label: 'Shoes and boards.' },
      ],
    },
  ]);
  assert.deepEqual(readAsk(1, 'Pick one  A · C').options, []);
  assert.deepEqual(readAsk(1, 'Which?  A · B').options, [
    { letter: 'A', label: '' },
    { letter: 'B', label: '' },
  ]);
});

test('a command fenced under a question keeps its lines', () => {
  const c = readCard('**Needs you**\n1. **Deploy it.** Run this:\n   ```\n   ! npx deploy --a\n   1. not an item\n   ```\n2. Then?  A yes · B no');
  assert.equal(c.asks.length, 2);
  assert.equal(c.asks[0].text, '**Deploy it.** Run this:\n```\n! npx deploy --a\n1. not an item\n```');
  assert.deepEqual(c.asks[1].options.map((o) => o.letter), ['A', 'B']);
});

test("a dot inside an option's quote or brackets stays in it, and prose after the last option goes back to the question", async () => {
  const { suggested } = await import('../src/nebula/replycard.ts');
  const c = readCard(`**Needs you**
1. Which look for event chills?  A as built today (poster behind our title) · B poster tile (card takes the poster's colour) · C admit one (B plus a stub: "ADMIT ONE · Standard Time · DOORS 10 PM") · D marquee (blurred poster with a venue strip). I'd go with **C**. Option A shows the real problem.
2. Can you test one thing on your phone? Search a show and send the chill to yourself.`);
  assert.deepEqual(c.asks[0], {
    n: 1,
    text: "Which look for event chills? I'd go with **C**. Option A shows the real problem.",
    options: [
      { letter: 'A', label: 'as built today (poster behind our title)' },
      { letter: 'B', label: "poster tile (card takes the poster's colour)" },
      { letter: 'C', label: 'admit one (B plus a stub: "ADMIT ONE · Standard Time · DOORS 10 PM")' },
      { letter: 'D', label: 'marquee (blurred poster with a venue strip)' },
    ],
  });
  assert.deepEqual(c.asks[1].options, []);
  assert.deepEqual(suggested(c), { 1: 'C' });
  assert.deepEqual(readAsk(1, 'Ship?  A today · B Monday').options[1], { letter: 'B', label: 'Monday' });
});

test('a numbered list a lead-in line introduces stays under it, not as decisions', () => {
  const c = readCard(`**Contract reviewed.**

**Needs you**
- Send the reply draft.

**What the reply asks for**

Before you sign:
1. Pay the onboarding time.
2. Insurance proof within 30 days.

Also asked:

3. Net 15 from February.
4. An indemnity that runs both ways.

**Decisions**
1. Also ask for 30 days' notice?  A leave it out · B add it
2. Push the commit?  A push · B leave it local`);
  assert.deepEqual(
    c.asks.map((a) => [a.n, a.options.map((o) => o.letter).join('')]),
    [
      [1, 'AB'],
      [2, 'AB'],
    ],
  );
  assert.match(c.asksNote, /Before you sign:\n1\. Pay the onboarding time\.\n2\. Insurance proof within 30 days\./);
  assert.match(c.asksNote, /Also asked:\n\n3\. Net 15 from February\.\n4\. An indemnity that runs both ways\./);
});

test('a lead-in list item that offers a choice is still a decision', () => {
  const c = readCard('**Needs you**\nTwo things:\n1. Ship it?  A yes · B no\n2. Read the draft.');
  assert.deepEqual(c.asks.map((a) => a.n), [1]);
  assert.match(c.asksNote, /Two things:\n2\. Read the draft\./);
});

test('a question under a lead-in line or bold heading is still a decision', () => {
  for (const [t, n] of [
    ['**Needs you**\nTwo questions:\n1. What should the app be called?\n2. Which port should it use?', [1, 2]],
    ['**Needs you**\nDecisions:\n1. Ship today?\n2. Which name, Orbit or Lens?', [1, 2]],
    ['**Needs you**\n**Before merging**\n1. Should I squash the commits?', [1]],
    ['**Needs you**\nBefore you sign:\n1. Pay the onboarding time.\n2. Which start date works for you?', [2]],
  ]) {
    assert.deepEqual(readCard(t).asks.map((a) => a.n), n, t);
  }
  assert.match(
    readCard('**Needs you**\nBefore you sign:\n1. Pay the onboarding time.\n2. Which start date works for you?').asksNote,
    /Before you sign:\n1\. Pay the onboarding time\./,
  );
});

test('a terminal prompt is shown with what you asked and what the thread said this turn', async () => {
  const { promptContext } = await import('../src/nebula/replyPassage.ts');
  const entries = [
    { n: 0, kind: 'you', text: 'fix the header' },
    { n: 1, kind: 'claude', text: 'Header fixed.' },
    { n: 2, kind: 'you', text: '1 A' },
    { n: 3, kind: 'you', text: 'now run the e2e suite' },
  ];
  assert.deepEqual(promptContext(entries), { asked: 'now run the e2e suite', said: '' });
  // A card you just answered isn't what it's doing now.
  assert.deepEqual(promptContext(entries.slice(0, 3)), { asked: 'fix the header', said: '' });
  assert.deepEqual(promptContext([...entries, { n: 4, kind: 'claude', text: 'Running it.' }]), { asked: 'now run the e2e suite', said: 'Running it.' });
  assert.deepEqual(promptContext(entries.slice(0, 2)), { asked: 'fix the header', said: 'Header fixed.' });
});

test('a decision asked again shows the why only its first asking gave', async () => {
  const { pendingCard } = await import('../src/nebula/openDecisions.ts');
  const { withBefore } = await import('../src/nebula/askVersions.ts');
  const first = `**Resumed**

**Needs you**
1. **How should S9 count spend against a thread's budget?** On real data, counting a thread's whole 30-day spend against the $10 default would flag most long threads as Stuck at once.
   A: count only spend since your last prompt *(my pick)* · B: merge as is · C: drop the budget check

**🟠 Keep open:** decision 1 is waiting on you.`;
  const again = `**#174 is mergeable again**

**Needs you**
1. **How should S9 count spend against a thread's budget?** A: only spend since your last prompt *(my pick)* · B: merge as is · C: drop the budget check. #174 stays a draft until you pick.

**🟠 Keep open:** decision 1 is waiting on you.`;
  const latest = `**S26 is built**

**Needs you**
1. **How should S9 count spend against a thread's budget?** A: only spend since your last prompt *(my pick)* · B: merge as is · C: drop the budget check. The leads are stacked behind this.
2. **Old spec branch:** still waiting on you.

**🟠 Keep open:** decision 1 is holding the lead stack.`;
  const entries = [
    { n: 1, kind: 'claude', text: first },
    { n: 2, kind: 'claude', text: again },
    { n: 3, kind: 'claude', text: latest },
  ];
  const card = withBefore(readCard(latest), entries, 3);
  assert.equal(
    card.asks[0].before,
    "On real data, counting a thread's whole 30-day spend against the $10 default would flag most long threads as Stuck at once.",
  );
  assert.equal(card.asks[1].before, undefined);
  assert.equal(pendingCard(entries).card.asks[0].before, card.asks[0].before);
  // Asked once, there's nothing earlier to add.
  assert.equal(withBefore(readCard(first), entries, 1).asks[0].before, undefined);
  // Something said again already isn't repeated.
  const same = withBefore(readCard(first), [entries[0], { n: 2, kind: 'claude', text: first }], 2);
  assert.equal(same.asks[0].before, undefined);
});

test('a "**Needs you.**" heading with a sentence after it starts the decisions, and an all-bold option is the pick', () => {
  const c = readCard(`**Done.**

**Needs you.** My pick is in bold.
1. Domain: **A buy one now** · B wait
2. Id: A keep it · **B a new one**. Depends on 1.
3. Tabs: A four · B five`);
  assert.equal(c.asksNote.includes('My pick is in bold.'), true);
  assert.deepEqual(c.asks.map((a) => a.options.map((o) => o.label)), [['buy one now', 'wait'], ['keep it', 'a new one'], ['four', 'five']]);
  assert.equal(c.asks[1].text, 'Id: Depends on 1.');
  assert.deepEqual(suggested(c), { 1: 'A', 2: 'B' });
});

test('an own-line option written all in bold is read too', () => {
  const c = readCard(`**Needs you**
1. Ship it?
   - **A today**
   - B Monday`);
  assert.deepEqual(c.asks[0].options, [{ letter: 'A', label: 'today', bold: true }, { letter: 'B', label: 'Monday' }]);
});

test('Reader finds both absolute and sandbox pictures in prose, links and Markdown images', () => {
  for (const href of ['/data/repos/liquid-studio/ninebark/preview.png', 'sandbox:/mnt/data/a%20b.png']) {
    const path = decodeURIComponent(href.replace(/^sandbox:/, ''));
    for (const text of [href, `[open](${href})`, `![shot](${href})`]) {
      assert.deepEqual(readCard(text).images, [path]);
    }
  }
  assert.deepEqual(readCard('![x](sandbox://host/a.png) [x](https://host/a.png)').images, []);
});

test("choices under a heading of the reply's own are a decision, and the heading stays over them", () => {
  const c = readCard('Yes, it is under way.\n\n**What changes**\n\n- Less noise.\n\n**Still open from yesterday**\n\n1. Should I resend the audit? It may not have started. **A** resend it (my pick) · **B** wait · **C** drop it');
  assert.equal(c.body, 'Yes, it is under way.\n\n**What changes**\n\n- Less noise.\n\n**Still open from yesterday**');
  assert.deepEqual(c.asks.map((a) => [a.n, a.options.map((o) => o.letter).join('')]), [[1, 'ABC']]);
});

test('a numbered list that asks nothing, or a choice shown in a code block, stays as written', () => {
  for (const text of ['Here.\n\n**Plans**\n\n1. We compared **A** the old one · **B** the new one', 'Here.\n\n**Format**\n\n```\n1. Ship? **A** today · **B** Monday\n```']) {
    const c = readCard(text);
    assert.equal(c.asks.length, 0);
    assert.equal(c.body, text);
  }
});

test("a reply's own headline stays when only choices follow it", () => {
  const c = readCard("**The audit didn't go out**\n\n1. Should I resend it? It may not have started. **A** resend it · **B** drop it");
  assert.equal(c.headline, "The audit didn't go out");
  assert.equal(c.asks.length, 1);
});

test('choices numbered 1 twice, or with more said after them, stay as written', () => {
  const shop = '**Shop**\n\n1. Ship it? Tests pass. **A** today · **B** Monday';
  for (const after of ['**Billing**\n\n1. Retry it? It failed twice. **A** retry · **B** drop it', '1. Retry it? It failed twice. **A** retry · **B** drop it', 'The rest is done.']) {
    const c = readCard(`Two things.\n\n${shop}\n\n${after}`);
    assert.equal(c.asks.length, 0);
    assert.equal(c.body, `Two things.\n\n${shop}\n\n${after}`);
  }
});

test('a line indented under a choice goes with its question', () => {
  const c = readCard('Here.\n\n**Open**\n\n1. Ship it? Tests pass. **A** today · **B** Monday\n   B waits for the review.\n2. Tell them? They asked. **A** yes · **B** no');
  assert.equal(c.body, 'Here.\n\n**Open**');
  assert.deepEqual(c.asks.map((a) => a.n), [1, 2]);
  assert.match(c.asks[0].text, /B waits for the review\./);
});

test('a choice with a colon for its question mark is one, beside others that are', () => {
  const letters = (t) => readCard(t).asks.map((a) => `${a.n}${a.options.map((o) => o.letter).join('')}`);
  assert.deepEqual(letters('3 wait on you.\n1. Case study?  A real · B anonymous\n2. Failed cards (storefront, 9h): A retry · B ask first'), ['1AB', '2AB']);
  assert.deepEqual(letters('1. Failed cards (storefront): A retry · B ask first\n\n2. Case study?  A real · B anonymous'), ['1AB', '2AB']);
  // A list with no question in it stays a list.
  assert.deepEqual(letters('Vitamins:\n1. Carrots: A and more · B none'), []);
  assert.deepEqual(letters('1. Ship today?  A yes · B no\n2. Note: all is well'), ['1AB']);
  // Nor does one whose number a question has: "1 A" couldn't tell them apart.
  assert.deepEqual(letters('1. Merged: A header · B footer\n\n1. Ship today?  A yes · B no'), ['1AB']);
});

test('a line that only repeats the marked picks goes, and one that says more stays', () => {
  const note = (line) => withoutPicks(readCard(reply.replace("I'd pick **1A, 2B**.", line)));
  assert.equal(note("I'd pick **1A, 2B**."), '');
  assert.equal(note('My picks: 1A and 2B'), '');
  assert.equal(note("I'd pick **1A**, because it's seen first."), "I'd pick **1A**, because it's seen first.");
  // There's no D to mark, so it's only said here.
  assert.equal(note("I'd pick 1D."), "I'd pick 1D.");
});

test('options together on the line under the question, only the first letter in bold', () => {
  const c = readCard(`**Fixed.**

**Needs you**

These are the same questions as before:
1. Is it good to merge? - you asked to see pictures first
   **A** merge it (my pick) · B change something first
   Picture: \`/tmp/after.png\`
2. Should the Inbox stay?
   - **A** stay · **B** hide it, as now`);
  assert.deepEqual(c.asks.map((a) => a.options.map((o) => `${o.letter} ${o.label}`)), [['A merge it (my pick)', 'B change something first'], ['A stay', 'B hide it, as now']]);
  assert.equal(c.asks[0].text, 'Is it good to merge? - you asked to see pictures first Picture: `/tmp/after.png`');
  assert.equal(c.asks[1].text, 'Should the Inbox stay?');
  assert.deepEqual(suggested(c), { 1: 'A' });
  assert.deepEqual(noteAround(c), { before: 'These are the same questions as before:', after: '' });
});

test('a note under the questions stays under them, with what its colon leads into', () => {
  const around = (note) => noteAround(readCard(`**Needs you**\n1. Ship?  A today · B Monday\n\n${note}`));
  for (const note of ['Then run:\n\n```\nnpm test\n```', 'Also:\n- restart it', 'I need this today.']) assert.deepEqual(around(note), { before: '', after: note });
});
