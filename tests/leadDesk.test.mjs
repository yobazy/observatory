import test from 'node:test';
import assert from 'node:assert/strict';

const data = new Map();
globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k), clear: () => data.clear() };

const { answerLine, answerWords, openQuestions, readDesk, spokenAnswer, unclearLine, withoutList, wordingOf } = await import('../src/nebula/leadDesk.ts');
const { deskRulesLine, DESK_RULES, TOP_ASKS_NEWS } = await import('../src/nebula/leadDeskRules.ts');
const { hold, oncePerPr, reportWakes, splitHeld, wakes, withHeld } = await import('../src/nebula/leadWake.ts');
const { turnReplies } = await import('../src/nebula/leadChat.ts');
const store = await import('../src/nebula/leadDeskStore.ts');
const { chatItems, chatPreview, deskTalk, splitAsks } = await import('../src/nebula/projectChat.ts');
const { leadLog } = await import('../src/nebula/leadLog.ts');
const { withoutActions } = await import('../src/nebula/leadActions.ts');
const { leadPrompt } = await import('../src/nebula/lead.ts');

const RETRIES =
  'QUESTION Cart retries: Stop after three tries? | about: #12 | why: Shoppers see it. | wait: it keeps trying | A Stop and tell them (my pick): they see a message | B Keep trying: they see nothing';
/** Entries from [kind, text] pairs, a minute apart, after a starting prompt. */
const said = (...pairs) => [{ n: 0, kind: 'you', text: 'You are the lead…', at: 0 }, ...pairs.map(([kind, text], i) => ({ n: i + 1, kind, text, at: (i + 1) * 60 }))];
const names = (d) => openQuestions(d).map((q) => q.name);

test('a QUESTION line reads as its name, words, fields, options and the lead\'s pick, and one inside a code fence doesn\'t', () => {
  const d = readDesk(said(['claude', `Here.\n${RETRIES}\n\`\`\`\nQUESTION Fenced: no?\n\`\`\`\nNOW: Waiting on tests.`]));
  const [q, ...rest] = openQuestions(d);
  assert.equal(rest.length, 0);
  assert.deepEqual(
    { name: q.name, text: q.text, about: q.about, why: q.why, wait: q.wait, pick: q.pick, options: q.options },
    {
      name: 'Cart retries',
      text: 'Stop after three tries?',
      about: '#12',
      why: 'Shoppers see it.',
      wait: 'it keeps trying',
      pick: 'A',
      options: [
        { letter: 'A', label: 'Stop and tell them', detail: 'they see a message' },
        { letter: 'B', label: 'Keep trying', detail: 'they see nothing' },
      ],
    },
  );
  assert.equal(d.now.text, 'Waiting on tests.');
});

test('a question repeated word for word stays one question, keeps its place and first time, and stays answered once answered', () => {
  const open = readDesk(said(['claude', RETRIES], ['claude', 'QUESTION Refunds: From whom?'], ['claude', RETRIES]));
  assert.deepEqual(names(open), ['Cart retries', 'Refunds']);
  assert.equal(openQuestions(open)[0].askedAt, 60);
  const answer = answerLine({ name: 'Cart retries', text: 'Stop after three tries?' }, 'B, Keep trying');
  const after = readDesk(said(['claude', RETRIES], ['you', answer], ['claude', RETRIES]));
  assert.deepEqual(names(after), []);
  assert.equal(after.questions[0].outcome, 'B, Keep trying');
});

test('a question whose name has quotes in it is answered by your answer', () => {
  const ask = '**Needs you**\n1. Sync main (it holds #1 "Audit, tests")?  A Start it now · B Wait';
  const open = openQuestions(readDesk(said(['claude', ask])));
  assert.equal(open.length, 1);
  // A desk kept from before still has the name with double quotes.
  const kept = { now: null, questions: open.map((q) => ({ ...q, id: q.name.toLowerCase() })) };
  const done = readDesk(said(['claude', ask], ['you', answerLine(open[0], 'B, Wait')]), kept);
  assert.deepEqual(names(done), []);
  assert.equal(done.questions.length, 1);
  assert.equal(done.questions[0].outcome, 'B, Wait');
});

test('more context on a listed question asks for a short name, and the new question takes its place', () => {
  const ask = '**Needs you**\n1. Sync main (it holds #1 "Audit, tests")?  A Start it now · B Wait';
  const [q] = openQuestions(readDesk(said(['claude', ask])));
  assert.match(unclearLine(q), /short name/);
  assert.doesNotMatch(unclearLine({ name: 'Refunds', text: 'From whom?' }), /short name/);
  const asked = readDesk(said(['claude', ask], ['you', unclearLine(q)]));
  assert.equal(openQuestions(asked)[0].unclear, true);
  const again = readDesk(said(['claude', ask], ['you', unclearLine(q)], ['claude', 'QUESTION Jaguar walk: Add the new walk? | A Yes | B Not yet']));
  assert.deepEqual(names(again), ['Jaguar walk']);
  // Asked again word for word, it isn't still being asked about.
  const same = readDesk(said(['claude', RETRIES], ['you', unclearLine({ name: 'Cart retries', text: 'x' })], ['claude', RETRIES]));
  assert.equal(openQuestions(same)[0].unclear, undefined);
});

// As the log has it when an answer is typed in right behind a thread's ask.
const askThen = (line) => `[question from session "external nebula CLI"]\nAre you back? Reply in one line.\n\nAnswer concisely; your reply is returned to the asking session.${line}`;
const LIST = '**Needs you**\n1. Ship the "new footer"?  A Ship · B Wait\n2. Rename the shop?  A Yes · B No';
const states = (d) => d.questions.map((q) => [q.name, q.state, !!q.unclear]);

test("an answer joined to the end of a thread's ask is read, and leaves the rest of the list open", () => {
  const [first] = openQuestions(readDesk(said(['claude', LIST])));
  assert.deepEqual(states(readDesk(said(['claude', LIST], ['you', askThen(answerLine(first, 'A, Ship'))]))), [
    ['Ship the "new footer"', 'answered', false],
    ['Rename the shop', 'open', false],
  ]);
  assert.deepEqual(states(readDesk(said(['claude', LIST], ['you', askThen(unclearLine(first))]))), [
    ['Ship the "new footer"', 'open', true],
    ['Rename the shop', 'open', false],
  ]);
  // The same on a line of its own, inside a paste, and for a named question.
  const pasted = `<pasted_content id="x">\n${askThen('')}\n</pasted_content id="x">\n${answerLine(first, 'A, Ship')}`;
  assert.deepEqual(names(readDesk(said(['claude', LIST], ['you', pasted]))), ['Rename the shop']);
  const named = readDesk(said(['claude', RETRIES], ['you', askThen(answerLine({ name: 'Cart retries', text: 'x' }, 'B, Keep trying'))]));
  assert.equal(named.questions[0].outcome, 'B, Keep trying');
});

test("a reply to a thread's ask is yours too only when your answer went in behind it", () => {
  const reply = 'QUESTION New footer: Show the new footer?';
  const after = (you) => names(readDesk(said(['you', you], ['claude', reply])));
  const answer = answerLine({ name: 'Sync', text: 'Sync?' }, 'no idea');
  assert.deepEqual(after(askThen('')), []);
  assert.deepEqual(after(askThen('[observatory] finished: A on a (agent a1)')), []);
  assert.deepEqual(after(askThen(answer)), ['New footer']);
  // A thread that quotes such a line in its question isn't you answering.
  assert.deepEqual(after(`[question from session "Fix"]\nWhat is ${answer}\n\nAnswer concisely; your reply is returned to the asking session.`), []);
});

test("an answer in with a thread's ask isn't words of yours, so the lead's action lines still stand", () => {
  const act = 'MERGE #12: checks pass';
  const since = (you) => turnReplies(said(['claude', act], ['you', you]))[0].since;
  assert.equal(since(askThen(answerLine({ name: 'Sync', text: 'Sync?' }, 'A, Yes'))), 'app');
  assert.equal(since(askThen('')), 'app');
  assert.equal(since('Wait, not yet'), 'words');
});

test('a question written again under its name with other words is the same question, reworded, and opens again if it was answered', () => {
  const again = 'QUESTION cart retries: Tell shoppers when their cart fails? | A Yes | B No';
  const d = readDesk(said(['claude', RETRIES], ['you', unclearLine({ name: 'Cart retries', text: 'Stop after three tries?' })]));
  assert.equal(openQuestions(d)[0].unclear, true);
  const e = readDesk(said(['claude', RETRIES], ['you', unclearLine({ name: 'Cart retries', text: 'x' })], ['claude', again]));
  assert.equal(openQuestions(e).length, 1);
  assert.equal(openQuestions(e)[0].text, 'Tell shoppers when their cart fails?');
  assert.equal(openQuestions(e)[0].unclear, undefined);
  // Its place among the others, asked in the same reply, doesn't move.
  const two = readDesk(said(['claude', `${RETRIES}\nQUESTION Refunds: From whom?`], ['claude', again]));
  assert.deepEqual(names(two), ['cart retries', 'Refunds']);
  assert.notEqual(wordingOf(openQuestions(d)[0]), wordingOf(openQuestions(e)[0]));
});

test('SETTLED takes a question off, and the same words asked after that put it back', () => {
  assert.deepEqual(names(readDesk(said(['claude', RETRIES], ['claude', 'SETTLED Cart retries: the PR merged']))), []);
  assert.deepEqual(names(readDesk(said(['claude', RETRIES], ['claude', 'SETTLED Cart retries: merged'], ['claude', RETRIES]))), ['Cart retries']);
});

test('reading the same transcript again changes nothing, and a question whose reply was dropped from it stays', () => {
  const entries = said(['claude', RETRIES], ['claude', 'QUESTION Refunds: From whom?'], ['claude', 'SETTLED Refunds: support']);
  const once = readDesk(entries);
  assert.deepEqual(readDesk(entries, once), once);
  assert.deepEqual(names(readDesk(entries.slice(2), once)), ['Cart retries']);
});

test("a question in the reply to another thread's nebula ask isn't asked of you", () => {
  assert.deepEqual(names(readDesk(said(['you', '\n<pasted_content id="x">\n[question from session "Fix"]\nWhich?'], ['claude', RETRIES]))), []);
});

test('a lead from before the desk: its latest Needs you list is the questions, the next list replaces it, and your reply or its first desk line clears it', () => {
  const list = (a) => `**Done.**\n\n**Needs you**\n${a}`;
  const first = list('1. Ship it? A now · B Monday\n2. Pick a name — your call');
  const d = readDesk(said(['claude', first]));
  assert.deepEqual(names(d), ['Ship it', 'Pick a name — your call']);
  assert.deepEqual(names(readDesk(said(['claude', first], ['claude', 'CI passed.']))).length, 2);
  assert.deepEqual(names(readDesk(said(['claude', first], ['claude', list('1. Remove the folder? A yes · B no')]))), ['Remove the folder']);
  assert.deepEqual(names(readDesk(said(['claude', first], ['you', '1 A']))), []);
  assert.deepEqual(names(readDesk(said(['claude', first], ['claude', 'NOW: All quiet.']))), []);
});

test('your answer carries the question by name and in words, with your note whole', () => {
  const q = readDesk(said(['claude', RETRIES])).questions[0];
  assert.equal(answerLine(q, answerWords(q, 'B', 'but log\nit')), '[observatory] the user answered "Cart retries": B, Keep trying. Note: but log it (your question: Stop after three tries?)');
  assert.equal(answerWords(q, 'decline'), 'none of these');
  assert.equal(answerWords(q, 'stop after five'), 'stop after five');
});

test('words that name an open question answer it, a bare letter answers the one showing, and anything else is a message', () => {
  const open = openQuestions(readDesk(said(['claude', RETRIES], ['claude', 'QUESTION Cart: Keep it? | A Yes | B No'])));
  const got = (text, showing) => {
    const s = spokenAnswer(open, text, showing);
    return s && [s.q.name, s.pick];
  };
  assert.deepEqual(got('cart retries, b'), ['Cart retries', 'B']);
  assert.deepEqual(got('On cart retries: stop after five'), ['Cart retries', 'stop after five']);
  assert.deepEqual(got('Cart retries keep trying.'), ['Cart retries', 'B']);
  assert.deepEqual(got('b', open[1]), ['Cart', 'B']);
  assert.equal(got('b'), null);
  assert.equal(got('cart retries are failing again'), null);
  assert.equal(got('start a task for search'), null);
});

test('only what a lead must act on wakes it: failures always, a thread it minds when it moves on, its own task by its report', () => {
  const minding = { started: (id) => id === 'mine', nudged: (id) => id === 'poked' };
  const woke = (kind, threadId) => wakes({ kind, threadId }, minding);
  assert.deepEqual(['failed', 'CI failed'].map((k) => woke(k, 'other')), [true, true]);
  assert.deepEqual(['finished', 'needs you', 'PR opened', 'CI passed', 'PR merged', 'safe to close'].map((k) => woke(k, 'other')), [false, false, false, false, false, false]);
  assert.deepEqual(['finished', 'CI passed', 'PR merged', 'safe to close'].map((k) => woke(k, 'poked')), [true, true, true, true]);
  assert.deepEqual(['finished', 'CI passed', 'PR merged'].map((k) => woke(k, 'mine')), [false, true, true]);
  assert.equal(reportWakes({ kind: 'nudged', agentId: 'a' }), false);
  assert.equal(reportWakes({ kind: 'refused', action: { kind: 'merge', pr: 1, why: '' }, reason: 'no' }), true);
});

test('three threads on one PR raise one event, and a thread that ends three turns is held as its latest line', () => {
  const e = (threadId, kind, pr) => ({ threadId, kind, projectId: 'p', leadId: 'l', ...(pr ? { pr } : {}) });
  assert.deepEqual(oncePerPr([e('a', 'CI passed', 5), e('b', 'CI passed', 5), e('b', 'PR merged', 5), e('c', 'finished')]).map((x) => [x.threadId, x.kind]), [['a', 'CI passed'], ['b', 'PR merged'], ['c', 'finished']]);
  const fin = (id, what) => `[observatory] finished: T on b (agent ${id}): ${what}`;
  assert.deepEqual(hold([fin('a', 'one'), fin('b', 'one')], [fin('a', 'two')]), [fin('b', 'one'), fin('a', 'two')]);
});

test('a top lead started before its prompt said how to ask is told once', () => {
  assert.deepEqual(store.topAsksOwed('T'), [TOP_ASKS_NEWS]);
  assert.match(TOP_ASKS_NEWS, /^\[observatory\] [^\n]*A today · B Monday[^\n]*$/);
  store.rulesTold('T');
  assert.deepEqual(store.topAsksOwed('T'), []);
  // Not shown in the chat or its log, above your words or with other news.
  const row = (x) => `${x.kind}: ${x.text}`;
  const sent = withHeld('What needs me?', [TOP_ASKS_NEWS, '[observatory] nudged a1']);
  assert.deepEqual(chatItems(said(['you', withHeld('What needs me?', [TOP_ASKS_NEWS])]), { leadId: 'T' }).map(row), ['me: What needs me?']);
  assert.equal(chatItems(said(['you', sent]), { leadId: 'T' }).length, 2);
  assert.ok(!chatItems(said(['you', sent]), { leadId: 'T' }).some((x) => /how you ask/i.test(x.text)));
});

test("the desk's rules go once, and lines this copy of the app kept held aren't sent from it after a restart", () => {
  assert.deepEqual(store.rulesOwed('L'), [deskRulesLine()]);
  store.rulesTold('L');
  store.showHeld('L', ['[observatory] nudged a1']);
  store.reloadDesks();
  assert.deepEqual([store.rulesOwed('L'), store.deskRecord('L').held], [[], []]);
});

test('an answer on its way hides its question until the transcript has it, and brings it back if it never arrives', () => {
  store.noteDesk('M', said(['claude', RETRIES]));
  const q = openQuestions(store.deskRecord('M').desk)[0];
  store.noteSent('M', q, 'B', 1_000);
  const open = (queued, now) => store.waitingOnYou(store.deskRecord('M'), queued, now).open.length;
  assert.deepEqual([open(false, 2_000), open(true, 3_600_000), open(false, 3_600_000)], [0, 0, 1]);
  store.noteDesk('M', said(['claude', RETRIES], ['you', answerLine(q, 'B, Keep trying')]));
  assert.deepEqual([store.deskRecord('M').sent, open(false, 3_600_000)], [{}, 0]);
});

test('a restarted lead takes over the questions and is told they stand', () => {
  store.noteDesk('old', said(['claude', RETRIES]));
  store.handOver('old', 'new');
  assert.deepEqual(store.standing('new').map((q) => q.name), ['Cart retries']);
});

test('broken storage reads as an empty desk', () => {
  data.set('observatory.leadDesk', '{"X":{"desk":{"questions":[null,{"id":1}]},"held":"no"},"Y":null}');
  store.reloadDesks();
  assert.deepEqual(store.deskRecord('X'), { desk: { now: null, questions: [] }, held: [], did: [], told: false, sent: {} });
  data.set('observatory.leadDesk', 'nope');
  store.reloadDesks();
  assert.deepEqual(store.rulesOwed('X'), [deskRulesLine()]);
});

test('the chat shows your words without the held lines under them, hides the desk\'s rules and "Noted", and the desk keeps only what you two said', () => {
  const held = [deskRulesLine(), '[observatory] nudged a1'];
  const entries = said(['you', withHeld('How is it going?', held)], ['claude', 'Well.\n\nNOW: Fine.'], ['you', '[observatory] CI failed #3: T on b (agent a1): lint'], ['claude', 'Told it to fix lint.'], ['you', '[observatory] finished: T on b (agent a1)'], ['claude', 'Noted.']);
  const items = chatItems(entries, { leadId: 'L', name: () => 'Tidy up' });
  assert.deepEqual(
    items.map((i) => [i.kind, i.text]),
    [
      ['event', 'Told how your desk works'],
      ['event', 'Nudged Tidy up'],
      ['me', 'How is it going?'],
      ['pet', 'Well.'],
      ['event', 'CI failed on #3: lint'],
      ['pet', 'Told it to fix lint.'],
      ['event', 'T finished'],
    ],
  );
  const { talk, notes } = deskTalk(items);
  assert.deepEqual([talk.map((i) => i.text), notes.map((i) => i.text)], [['How is it going?', 'Well.'], ['Told it to fix lint.']]);
  assert.equal(splitHeld(withHeld('Hi', held)).words, 'Hi');
  // Nothing in the rules is taken for a question or an answer.
  assert.deepEqual(readDesk(entries).questions, []);
});

test('the log has what the lead did, with when it happened, and leaves out turns ending', () => {
  const did = [{ at: 5_000, line: '[observatory] nudged a1' }];
  const entries = said(['you', '[observatory] nudged a1\n[observatory] finished: T on b (agent a1)\n[observatory] CI failed #3: T on b (agent a1): lint']);
  assert.deepEqual(leadLog(entries, did, [], readDesk([]), () => 'Tidy up').map((r) => [r.at, r.text]), [[60_000, 'CI failed on #3: lint'], [5_000, 'Nudged Tidy up']]);
});

test('where there is no desk, a QUESTION line still reads as a question, and the other lines are left out', () => {
  const text = withoutActions(`Hello.\n${RETRIES}\nNOW: x\nSETTLED Old: y`);
  const { body, asks } = splitAsks(text);
  assert.equal(body, 'Hello.');
  assert.equal(asks[0], '**Cart retries.** Stop after three tries?\n\n- **A** Stop and tell them: they see a message\n- **B** Keep trying: they see nothing');
  assert.equal(chatPreview(`${RETRIES}\nBack soon.`), 'Back soon.');
});

test('a reply loses its Needs you list and verdict where the desk shows them, and keeps its Details', () => {
  assert.equal(withoutList('It is slow.\n\n**Needs you**\n1. Shrink? A y · B n\n\n**Details**\n- 2 MB\n\n🟠 Keep open: 1'), 'It is slow.\n\n**Details**\n- 2 MB');
});

test("a project lead's prompt has the desk's rules, and asks for the why in a question", () => {
  const p = leadPrompt({ project: 'shop', path: '/s', notes: 'n.md' });
  assert.ok(p.includes(DESK_RULES));
  assert.match(DESK_RULES, /why: <why it's mine to decide>/);
});

test('a stall shows in what the lead did as something that woke it, with its thread to open', () => {
  const [row] = leadLog(said(['you', '[observatory] stalled: Cart Sync on cart-sync (agent a1): cut off mid-work, nothing committed']), [], [], { now: null, questions: [] });
  assert.deepEqual([row.kind, row.thread, row.text], ['woke', 'a1', 'Cart Sync stalled: cut off mid-work, nothing committed']);
});

test('logged model and effort switches leave both lists and named questions open', () => {
  for (const ask of [LIST, RETRIES]) {
    const lines = [['claude', ask]];
    const before = states(readDesk(said(...lines)));
    for (const command of ['/model sonnet', '/effort low', '/model gpt-6-luna --reasoning=low']) {
      lines.push(['you', command]);
      assert.deepEqual(states(readDesk(said(...lines))), before);
    }
  }
});
