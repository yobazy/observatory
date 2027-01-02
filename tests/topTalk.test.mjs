import test from 'node:test';
import assert from 'node:assert/strict';
import { answersGiven, openDecisions, quoteOf } from '../src/nebula/openDecisions.ts';
import { readCard, typedAnswers } from '../src/nebula/replycard.ts';
import { yourPicks, acrossCards, chatAsks, inYourWords, sayHint, backLines, notLanded, openCount, questionsIn, pickBack, replyIn, saidShort, takeLines, talkOf, withSends } from '../src/nebula/topTalk.ts';

const S = 1_000_000;
const NOW = (S + 100) * 1000;
const log = (...rows) => rows.map(([kind, text, at], n) => ({ n, kind, text, at: at ?? S + n }));
const ASK = 'Two things.\n\n**Needs you**\n1. Ship?  A Today · B Monday\n2. Email them?  A Yes · B No';
const none = new Set();
const START = 'You are the top lead (/home/me). Notes follow.';

test("a routine update doesn't end the decisions you haven't answered; your answer does", () => {
  const e = log(['you', START], ['you', 'what next?'], ['claude', ASK], ['you', '[observatory] leads: none running'], ['claude', 'Noted.']);
  assert.deepEqual(talkOf(e).map((x) => x.n), [1, 2]);
  assert.equal(openCount(e, none, NOW), 2);
  const answered = [...e, { n: 5, kind: 'you', text: '1 A, 2 B', at: S + 6 }, { n: 6, kind: 'claude', text: 'On it.', at: S + 7 }];
  assert.equal(openCount(answered, none, NOW), 0);
});

test('a decision left behind still counts until it is put away or three days old', () => {
  const e = log(['you', START], ['claude', ASK], ['you', '1 A'], ['claude', 'Shipping.']);
  assert.equal(openCount(e, none, NOW), 1);
  assert.equal(openCount(e, new Set([1]), NOW), 0);
  assert.equal(openCount(e, none, NOW + 4 * 86400e3), 0);
});

test('the assistant is told what the chat counts, through talk about something else', () => {
  const e = log(['you', START], ['claude', ASK], ['you', 'how is the login fix going?'], ['claude', 'Nearly there.']);
  const said = (rows) => chatAsks({ ...replyIn(rows), open: openCount(rows, none, NOW), questions: questionsIn(rows, none, NOW) });
  assert.deepEqual(said(e), { since: (S + 1) * 1000, asks: 'Ship? A Today · B Monday; Email them? A Yes · B No' });
  const one = [...e, { n: 4, kind: 'you', text: '1 A', at: S + 5 }, { n: 5, kind: 'claude', text: 'Shipping.', at: S + 6 }];
  assert.equal(said(one)?.asks, 'Email them? A Yes · B No');
  assert.equal(said([...one, { n: 6, kind: 'you', text: '2 B', at: S + 7 }, { n: 7, kind: 'claude', text: 'Fine.', at: S + 8 }]), null);
  assert.equal(said(log(['you', 'go'], ['claude', 'On it.\n\nASK_USER: Which port?']))?.asks, 'Which port?');
});

test("what it told another thread isn't to you", () => {
  const e = log(['you', START], ['you', '\n[question from session "Fix login"]\nWhich port?\n\nAnswer concisely; your reply is returned to the asking session.'], ['claude', 'Which one?\n\n1. Port?  A 80 · B 81']);
  assert.deepEqual(talkOf(e), []);
  assert.equal(openCount(e, none, NOW), 0);
});

test('what you sent shows until the log has it: under held lines, clipped, or in a session that started over', () => {
  const long = 'x'.repeat(9_000);
  const mine = (text, after = 1) => ({ text, after, at: S * 1000 });
  const e = log(['you', START], ['you', 'ok', S - 900], ['you', 'hello\n\n[observatory] leads: none running', S + 2], ['you', long.slice(0, 8_000), S + 3]);
  assert.deepEqual(notLanded([mine('hello'), mine(long), mine('ok')], e).map((m) => m.text), ['ok']);
  assert.deepEqual(notLanded([mine('again', 40)], log(['you', 'again', S + 1])), []);
  assert.equal(notLanded([mine('hello')], undefined).length, 1);
});

test('an answer sent after another message still closes its decisions', () => {
  const e = log(['you', START], ['claude', ASK], ['you', 'how much did storefront cost?'], ['claude', 'About $4.'], ['you', '1 A, 2 B'], ['claude', 'On it.']);
  assert.equal(openCount(e.slice(0, 4), none, NOW), 2);
  assert.equal(openCount(e, none, NOW), 0);
});

test('a second card before you answer the first leaves both open, and a question in words waits through an update', () => {
  const e = log(['you', START], ['claude', ASK], ['you', '[observatory] that check did not run'], ['claude', 'Another.\n\n**Needs you**\n1. Rename the repo?  A Yes · B No']);
  assert.equal(openCount(e, none, NOW), 3);
  const words = log(['you', START], ['claude', 'ASK_USER: which port?'], ['you', '[observatory] leads: none running'], ['claude', 'Noted.']);
  assert.equal(openCount(words, none, NOW), 1);
});

test("the row shows what it last said to you, and /clear's first message is yours", () => {
  const e = log(['you', 'morning'], ['claude', 'Hello.'], ['you', '[question from session "Fix login"]\nWhich port?\n\nAnswer concisely; your reply is returned to the asking session.'], ['claude', 'Use 80.']);
  assert.equal(replyIn(e).text, 'Hello.');
  assert.deepEqual(talkOf(e).map((x) => x.n), [0, 1]);
});

test('picks on earlier replies are one each, and go as lines that name the reply', () => {
  const open = [{ entry: 1, quote: 'Two things.', asks: [{ n: 1 }, { n: 2 }] }];
  let b = pickBack({}, 1, 1, 'A');
  b = pickBack(pickBack(b, 1, 1, 'B'), 1, 2, 'decline');
  const lines = backLines(b, open);
  assert.equal(lines, 'About your reply that starts "Two things.": 1 B\nAbout your reply that starts "Two things.": 2: decline');
  assert.equal(backLines(pickBack(b, 1, 2, 'decline'), open), 'About your reply that starts "Two things.": 1 B');
  assert.equal(saidShort(`only EU\n${lines}`), 'only EU\n1 B, 2: decline · on “Two things.”');
});

test('two replies that start the same are answered one at a time, and a note after an answer keeps it', () => {
  const card = (q) => `Morning.\n\n**Needs you**\n1. ${q}  A Yes · B No`;
  const e = log(['you', START], ['claude', card('Ship?')], ['you', 'hold on'], ['claude', card('Email them?')], ['you', 'hold on'], ['claude', 'Sure.']);
  const open = openDecisions(talkOf(e), -1, true);
  assert.deepEqual(open.map((o) => o.quote), ['Morning.', 'Morning. (Email them?)']);
  const after = [...e, { n: 6, kind: 'you', text: `${backLines({ 3: { 1: 'A' } }, open)} but only EU`, at: S + 9 }];
  assert.deepEqual(openDecisions(talkOf(after), -1, true).map((o) => o.entry), [1]);
});

test("a bare answer doesn't reach past choices offered since, nor stop at a card with none", () => {
  const offered = log(['claude', ASK], ['you', 'what about billing?'], ['claude', '1. Bill monthly or yearly?  A Monthly · B Yearly'], ['you', '1 B']);
  assert.equal(openDecisions(offered, -1).length, 1);
  const plain = log(['claude', ASK], ['claude', 'Done.\n\n**Needs you**\n1. Paste the key into Settings'], ['you', '1 A, 2 A']);
  assert.deepEqual(openDecisions(plain, -1), []);
});

test("a routine update is still the latest thing it said", () => {
  const e = log(['you', START], ['claude', ASK], ['you', '[observatory] leads: none running'], ['claude', 'Storefront merged its PR.']);
  assert.equal(replyIn(e).text, 'Storefront merged its PR.');
  assert.equal(openCount(e, none, NOW), 2);
});

test('answers as they are dictated close the decision, and words that only look like one do not', () => {
  const said = (text, card = ASK) => answersGiven(log(['claude', card], ['you', text]))[0] ?? {};
  const both = said('1 A, 2 A');
  assert.deepEqual(Object.keys(both), ['1', '2']);
  for (const text of ['1 a. 2 a.', 'ok 1 A, 2 A', 'one a and two a', '1. A\n2. A']) assert.deepEqual(said(text), both, text);
  for (const text of ['1 A but only the EU', "1 a and tell me when it's done", '1. A', 'yes, 1 A']) assert.deepEqual(said(text), { 1: 'A' }, text);
  for (const text of ['1 A sounds risky, why?', '2 B means it merges without me?', "1 A isn't clear to me", '1 A or B, what do you think', '1 A and B', '1 a day is fine', '3D printing', 'A new one', '1 Z but later']) assert.deepEqual(said(text), {}, text);
  const single = 'Hi.\n\n**Needs you**\n1. Ship?  A Yes · B No';
  for (const text of ['A', 'a.', 'ok, a', 'option A', 'A, but tomorrow']) assert.deepEqual(said(text, single), { 1: 'A' }, text);
  for (const text of ['go with B', 'B sounds good', 'B. Thanks']) assert.deepEqual(said(text, single), { 1: 'B' }, text);
  for (const text of ['A and B', "A, B, what's the difference?", 'B - what does that cost?', 'A new branch please', 'I think so', "A isn't clear"]) assert.deepEqual(said(text, single), {}, text);
  for (const text of ['1 is A, 2 is A', 'go with 1 A and 2 A', 'number one A, number two A', "Let's do 1 A, 2 A", 'A for both']) assert.deepEqual(said(text), both, text);
  assert.deepEqual(said('a bit later', single), {});
});

test('an answer to a list the lead gave since stays off the older card', () => {
  for (const offer of ['1. Which one?\n\nA) Monthly\nB) Yearly', '1. Say (A) monthly or (B) yearly.', '1. Monthly or yearly: A monthly, B yearly']) {
    const e = log(['claude', ASK], ['you', 'what about billing?'], ['claude', offer], ['you', '1 B']);
    assert.equal(openDecisions(e, -1).length, 1, offer);
    assert.equal(answersGiven(e)[0]?.[1], undefined, offer);
  }
  const done = log(['claude', ASK], ['claude', 'Also.\n\n**Needs you**\n1. Paste the key into Settings'], ['you', '1: done']);
  assert.equal(answersGiven(done)[0]?.[1], undefined);
});

test('a queued answer names its card, reads short, and comes apart again to be changed', () => {
  const e = log(['claude', ASK]);
  const quote = quoteOf(e, 0);
  const line = backLines({ 0: { 1: 'A', 2: 'decline' } }, [{ entry: 0, quote, asks: [{ n: 1 }, { n: 2 }] }]);
  // Another card came first: it isn't answered by it.
  const after = [...e, { n: 1, kind: 'claude', text: 'Morning.\n\n**Needs you**\n1. Ship?  A Yes · B No', at: S + 1 }, { n: 2, kind: 'you', text: line, at: S + 2 }];
  assert.deepEqual(answersGiven(after), { 0: { 1: 'A', 2: 'decline' } });
  assert.equal(saidShort(line), `1 A, 2: decline · on “${quote}”`);
  assert.deepEqual(takeLines(`only EU\n${line}`, new Map([[quote, 0]])), { back: { 0: { 1: 'A', 2: 'decline' } }, rest: 'only EU' });
  assert.equal(takeLines(line, new Map()).rest, line);
  assert.equal(openCount(withSends(e, [line], NOW * 1), none, NOW), 0);
});

test('an answer after a question still closes the card, and can be changed', () => {
  for (const between of ['It works in steps:\n1. Build it\n2. Ship it', 'A) is quicker, B) is safer.']) {
    const e = log(['claude', ASK], ['you', 'how?'], ['claude', between], ['you', '1 A, 2 B']);
    assert.deepEqual(openDecisions(e, -1), [], between);
  }
  const e = log(['claude', ASK], ['you', 'how?'], ['claude', 'Like so.'], ['you', '1 A but only the EU'], ['claude', 'Ok.'], ['you', 'actually 1 B']);
  assert.equal(answersGiven(e)[0][1], 'B');
});

test('the newest open question is kept through other talk, less what you answered', () => {
  const e = log(['claude', ASK], ['you', '1 A'], ['claude', 'Ok.'], ['you', 'how is it going?'], ['claude', 'Fine.']).map((x) => ({ at: 0, ...x }));
  const [q] = questionsIn(e, new Set(), 0);
  assert.deepEqual([q.text, q.open], [ASK, [2]]);
});

test('an answer with a question after it, or a second thought, is read as meant', () => {
  const said = (text, ask = ASK) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  for (const text of ['1 A, is that safe?', '1 A, why?', '1 A, or 1 B?', '1 A, 2 B, what happens then?', '1 A or 1 B']) assert.deepEqual(said(text), {}, text);
  assert.deepEqual(said('1 A, no wait, 1 B'), { 1: 'B' });
  assert.deepEqual(said('1 A no wait 1 B'), { 1: 'B' });
  for (const text of ['A for 1, B for 2', 'One, A. Two, B.', 'please do 1 A, 2 B', '1 A then 2 B', '1 A, 2 B, can you also fix the footer?', '1 A, 2 B. What next?']) assert.deepEqual(said(text), { 1: 'A', 2: 'B' }, text);
  assert.deepEqual(said('both A'), { 1: 'A', 2: 'A' });
  const yesNo = 'Ready.\n\n**Needs you**\n\n1. Merge it?  A Yes · B No, wait for David';
  assert.deepEqual(said('yes, merge it', yesNo), { 1: 'A' });
  assert.deepEqual(said('no', yesNo), { 1: 'B' });
  for (const text of ['yes but first show me', 'yes, why not?', 'yesterday was fine']) assert.deepEqual(said(text, yesNo), {}, text);
  // After something newer was said, a "yes" is to that.
  assert.deepEqual(answersGiven(log(['claude', yesNo], ['claude', 'Shall I tidy the branch too?'], ['you', 'yes']))[0] ?? {}, {});
});

test('an ordinary yes or no is not an answer, and slips and corrections are read right', () => {
  const said = (text, ask = ASK) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  const deploy = 'Ready.\n\n**Needs you**\n\n1. Deploy storefront tonight?  A Yes, deploy it · B No, hold it';
  for (const text of ['No, tell me about the invoices first', 'Yes, I saw that', "No, that's wrong", 'Yes. What changed since?', 'no idea']) assert.deepEqual(said(text, deploy), {}, text);
  for (const [text, l] of [['yes', 'A'], ['Yes please', 'A'], ['yes, deploy it', 'A'], ['No, hold it.', 'B'], ['no thanks', 'B']]) assert.deepEqual(said(text, deploy), { 1: l }, text);
  for (const text of ['Great, 1 A and 2 B', 'Thanks. 1 A, 2 B', '1 A & 2 B', '1 A / 2 B', 'option A for 1 and B for 2', 'for 1 A, for 2 B', "1 A, let's do 2 B", '1 A, 2 A, no, make that 2 B']) assert.deepEqual(said(text), { 1: 'A', 2: 'B' }, text);
  assert.deepEqual(said('I think 1 A'), { 1: 'A' });
  assert.deepEqual(said('1 A, 2 D'), { 1: 'A' });
});

test('a doubt about one decision leaves the others answered, and a take-back is no answer', () => {
  const said = (text, ask = ASK) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  // Tapped 1 A, with a note about the other.
  for (const text of ['1 A. 2 B sounds risky, why?', '1 A. 2 B sounds risky', '1 A, 2 B sounds risky, why?']) assert.deepEqual(said(text), { 1: 'A' }, text);
  for (const text of ['1 A, 2 B are both risky', '1 A, never mind', '1 A, actually leave it', "1 A, I don't like it", '1 A, not sure', '2 a.m. is when the backup runs']) assert.deepEqual(said(text), {}, text);
  for (const text of ['Number 1, option A. Number 2, option B.', 'I would go with 1 A and 2 B', 'definitely 1 A, 2 B', '1 A, 2 B sounds good', '1 A. 2 B. Is that safe?']) assert.deepEqual(said(text), { 1: 'A', 2: 'B' }, text);
  assert.deepEqual(said('1 decline, 2 A'), { 1: 'decline', 2: 'A' });
  assert.deepEqual(said('1 A, leave it running overnight'), { 1: 'A' });
});

test('"2 B" to a card with no 2 answers the one before it that has', () => {
  const one = 'Morning.\n\n**Needs you**\n1. Ship?  A Yes, ship it · B No';
  const e = log(['claude', ASK], ['you', 'what else?'], ['claude', one], ['you', '2 B']);
  assert.deepEqual(answersGiven(e), { 0: { 2: 'B' } });
  assert.deepEqual(answersGiven(log(['claude', ASK], ['claude', one], ['you', '1 A, 2 B'])), { 0: { 2: 'B' }, 1: { 1: 'A' } });
  const talked = log(['claude', one], ['you', 'how long?'], ['claude', 'An hour.'], ['you', 'yes, ship it']);
  // Once something else was said, words may be about that: it takes a number.
  assert.deepEqual(answersGiven(talked)[0] ?? {}, {});
  assert.deepEqual(answersGiven(log(['claude', one], ['you', 'how long?'], ['claude', 'An hour.'], ['you', '1 yes, ship it']))[0], { 1: 'A' });
  assert.deepEqual(answersGiven(log(['claude', one], ['you', 'how long?'], ['claude', 'An hour. Want a reminder?'], ['you', 'yes, ship it']))[0] ?? {}, {});
  assert.deepEqual(answersGiven(log(['claude', one], ['you', 'how long?'], ['claude', 'An hour.'], ['you', 'yes please']))[0] ?? {}, {});
});

test("answers in a decision's own words close it, and hesitating doesn't", () => {
  const said = (text, ask = ASK2) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  const ASK2 = 'Two.\n\n**Needs you**\n1. Resend the invoices?  A Resend tonight · B Wait for Monday\n2. How far may it go?  A Open a PR · B Merge when green';
  for (const text of ['Resend tonight, and open a PR', 'resend tonight. open PR', "let's resend tonight and open a PR"]) assert.deepEqual(said(text), { 1: 'A', 2: 'A' }, text);
  assert.deepEqual(said('merge when green'), { 2: 'B' });
  for (const text of ['resend tonight or Monday', 'open a PR for the footer', 'tonight', 'go ahead with both', 'resend tonight, wait for Monday']) assert.deepEqual(said(text), {}, text);
  const yn = (n) => `Hi.\n\n**Needs you**\n${Array.from({ length: n }, (_, i) => `${i + 1}. Merge #${i + 1}?  A Yes · B No`).join('\n')}`;
  for (const text of ['go ahead', 'do it', 'sure', 'yes, merge it']) assert.deepEqual(said(text, yn(1)), { 1: 'A' }, text);
  for (const text of ['ok', 'go ahead and tell me more', 'sure, but the footer is wrong']) assert.deepEqual(said(text, yn(1)), {}, text);
  for (const text of ['go ahead with both', 'yes to both']) assert.deepEqual(said(text, yn(2)), { 1: 'A', 2: 'A' }, text);
  assert.deepEqual(said('go ahead', yn(2)), {});
  assert.deepEqual(said('1 A by Friday'), { 1: 'A' });
  for (const text of ['1 A, let me think about it', '1 A, 2 B explain', '1 A, but first show me', '1 A, 2 B. Never mind']) assert.deepEqual(said(text), {}, text);
  assert.deepEqual(said('1 A, 2 B. Actually, make 2 A'), { 1: 'A', 2: 'A' });
  assert.deepEqual(said('1 A, 2 A. 2 B sounds risky'), { 1: 'A', 2: 'A' });
});

test("\"don't\" is never read as the option that says to, and answers go before a question about something else", () => {
  const said = (text, ask = ASK) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  const hold = 'Hi.\n\n**Needs you**\n1. Hold the 212 unsent invoices?  A Yes, hold them · B No, send them';
  const old = 'Hi.\n\n**Needs you**\n1. Delete the old branch?  A Yes · B No, keep it';
  for (const [text, ask] of [["don't send them", hold], ['do not send them', hold], ["don't keep it", old], ["no, don't keep it", old], ["yes, don't", old]]) assert.deepEqual(said(text, ask), {}, text);
  for (const [text, ask] of [["don't hold them", hold], ['no, send them', hold], ["don't delete it", old], ['no, keep it', old], ["don't", old]]) assert.deepEqual(said(text, ask), { 1: 'B' }, text);
  for (const text of ["1 A, 2 B, and what's the status of the cart?", '1 A, 2 B, how long will it take?', '1A, 2B, also is pc up?']) assert.deepEqual(said(text), { 1: 'A', 2: 'B' }, text);
  for (const text of ['1 A, 2 B, and what do you think?', '1 A, 2 B, is that safe?', '1 A, 2 B, and is that safe?']) assert.deepEqual(said(text), {}, text);
  for (const text of ['1 A, 2 a bit later', '1 A, 2 a lot more work']) assert.deepEqual(said(text), { 1: 'A' }, text);
  assert.deepEqual(said('1 a 2 a please'), { 1: 'A', 2: 'A' });
  for (const text of ['a and c', 'A, then B', 'b and a']) assert.deepEqual(said(text, old), {}, text);
});

test('only a clear answer closes a decision: an objection or a bare word never does', () => {
  const said = (text, ask = ASK) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  for (const tail of ["won't work", "can't work", 'needs more detail', 'has a problem', 'is too risky', 'too risky', 'never', "please don't", 'worries me', 'breaks the build', 'no way'])
    assert.equal(said(`1 A, 2 B ${tail}`)[2], undefined, tail);
  assert.deepEqual(said("1 A, 2 B won't work"), { 1: 'A' });
  for (const tail of ['but only the EU ones', 'by Friday', 'please', 'go ahead', 'sounds good', 'for now', ', thanks', '. Then deploy', 'and tell me when it is out', 'so we can move on']) assert.deepEqual(said(`1 A, 2 B${/^[,.]/.test(tail) ? '' : ' '}${tail}`), { 1: 'A', 2: 'B' }, tail);
  assert.deepEqual(said('1 A, sorry I meant 1 B'), { 1: 'B' });
  const yn = 'Hi.\n\n**Needs you**\n1. Merge #61?  A Yes · B No';
  for (const text of ['yeah no', 'yeah, no', 'No, do it', 'no, go ahead', 'A, never', 'A. No.', 'A, stop', 'A, cancel', 'A, wait', 'A, let me check first', 'A, no', 'A, no way']) assert.deepEqual(said(text, yn), {}, text);
  assert.deepEqual(said('A. Let me know when it lands', yn), { 1: 'A' });
  const two = 'Hi.\n\n**Needs you**\n1. Merge?  A Yes, merge · B No, wait\n2. Ship?  A Yes · B No';
  assert.deepEqual(said('no', two), {});
  const wait = 'Hi.\n\n**Needs you**\n1. Send when?  A Tonight · B Wait\n2. How?  A Open a PR · B Merge';
  for (const text of ['wait', 'Wait.', 'hold on', 'wait a sec']) assert.deepEqual(said(text, wait), {}, text);
  assert.deepEqual(said('1 wait', wait), { 1: 'B' });
  const talked = log(['claude', wait], ['you', 'how do the docs look?'], ['claude', 'Good.'], ['you', 'open a PR']);
  assert.deepEqual(answersGiven(talked)[0] ?? {}, {});
});

test('an answer that says more goes with your words whole, reads as you said it, and comes apart again', () => {
  const line = inYourWords('About your reply that starts "Two things.": 1 A', "1 A, 2 B won't work");
  assert.equal(saidShort(line), "1 A, 2 B won't work · on “Two things.”");
  assert.deepEqual(answersGiven(log(['claude', ASK.replace(/^[^\n]*/, 'Two things.')], ['you', line]))[0], { 1: 'A' });
  assert.deepEqual(takeLines(line, new Map([['Two things.', 0]])), { back: { 0: { 1: 'A' } }, rest: "1 A, 2 B won't work" });
  assert.equal(inYourWords('x', 'two\nlines'), null);
});

test('a spoken correction replaces the answer before it, and the ways people say several are read', () => {
  const said = (text, ask = ASK) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  for (const text of ['1 A, actually B', '1 A, no B', '1 A... no, B', '1 A, I mean B', '1 A, make that B', '1 A, scratch that, B']) assert.deepEqual(said(text), { 1: 'B' }, text);
  assert.deepEqual(said('1 A, 2 A, actually B'), { 1: 'A', 2: 'B' });
  for (const text of ["I'd say 1 A and 2 B", 'first one A, second one B', 'first A, second B', 'A on 1, B on 2', '1 A 2 B go', "1 A, 2 B let's go", '1 A 2 B all good', '1 A, 2 B my friend']) assert.deepEqual(said(text), { 1: 'A', 2: 'B' }, text);
  assert.deepEqual(said('change 1 to B'), { 1: 'B' });
  const yn = (n) => `Hi.\n\n**Needs you**\n${Array.from({ length: n }, (_, i) => `${i + 1}. Merge #${i + 1} now?  A Yes · B No, hold it`).join('\n')}`;
  for (const text of ['yes to 1, no to 2', '1 yes 2 no', '1 yes, 2 no']) assert.deepEqual(said(text, yn(2)), { 1: 'A', 2: 'B' }, text);
  for (const text of ['no, merge it now', 'no merge it']) assert.deepEqual(said(text, yn(1)), {}, text);
  for (const text of ['no', "no, don't merge it", 'no, hold it']) assert.deepEqual(said(text, yn(1)), { 1: 'B' }, text);
  assert.deepEqual(said('sounds good', yn(1)), { 1: 'A' });
  assert.deepEqual(said('first a quick question'), {});
});

test('the box says how to answer the decision still open', () => {
  const asks = readCard(ASK).asks;
  assert.equal(sayHint(asks.slice(1)), 'Say 2 A, or ask anything');
  assert.equal(sayHint(asks), 'Say 1 A, 2 B, or ask anything');
});

test('answers half by letter and half in words are all read', () => {
  const ask = 'Hi.\n\n**Needs you**\n1. Send?  A Today · B Monday\n2. Merge?  A Yes · B No';
  const said = (text) => answersGiven(log(['claude', ask], ['you', text]))[0] ?? {};
  assert.deepEqual(said('1 a and 2 yes'), { 1: 'A', 2: 'A' });
  assert.deepEqual(said('one A, to B'), { 1: 'A', 2: 'B' });
  assert.deepEqual(said('1 A, and tell me about 2'), { 1: 'A' });
});

const oneAsk = (q) => ['claude', `Hi.\n\n**Needs you**\n1. ${q}`];
const heardAs = (q, text) => answersGiven(log(oneAsk(q), ['you', text]))[0]?.[1] ?? null;

test('a yes or no is never read as its opposite', () => {
  const keep = 'Delete the old staging branch, or keep it?  A Yes, delete it · B No, keep it for now';
  const hold = 'Hold the deploy until Monday?  A Yes · B No';
  const skip = "Skip the emails?  A Yes, don't send them · B No, send them";
  for (const [q, text] of [[keep, 'yes, keep it'], [keep, 'yes keep the branch'], [keep, 'no, delete it'], [keep, "don't keep it"], [hold, "don't deploy"], [hold, 'yes, deploy'], [skip, "don't send them"], [skip, 'yes, send them'], [hold, 'yes but wait until Monday'], [keep, 'yes, only the emails, not this'], [keep, 'yes, for now keep it']]) assert.equal(heardAs(q, text), null, `${q} <- ${text}`);
  for (const [q, text, l] of [[keep, 'yes, delete it', 'A'], [keep, 'no, keep it', 'B'], [keep, "don't delete it", 'B'], [hold, 'yes, hold it', 'A'], [hold, "don't hold it", 'B'], [skip, 'yes, skip them', 'A'], ['Can I merge the PR?  A Yes · B No', 'yes, merge the PR', 'A'], ['Can I merge the PR?  A Yes · B No', "no, don't merge it", 'B']]) assert.equal(heardAs(q, text), l, `${q} <- ${text}`);
});

test('the clear ways people say an answer are read', () => {
  const send = 'Send the invoices?  A Yes · B No';
  const when = 'When should it ship?  A Today · B Monday';
  for (const [q, text, l] of [[send, 'yes but only the EU', 'A'], [send, 'yes, tomorrow', 'A'], [send, 'I think yes', 'A'], [when, 'A, not B', 'A'], [when, 'B rather than A', 'B'], [when, 'ship it Monday', 'B'], [when, 'make it Monday', 'B'], [when, 'today is fine', 'A']]) assert.equal(heardAs(q, text), l, text);
  const two = ['claude', 'Hi.\n\n**Needs you**\n1. Send?  A Today · B Monday\n2. Merge?  A Yes · B No'];
  for (const text of ['1 A I guess, 2 B', '1 A obviously, 2 B']) assert.deepEqual(answersGiven(log(two, ['you', text]))[0], { 1: 'A', 2: 'B' }, text);
});

test('"wait, no" next after a yes turns it round, and nothing later does', () => {
  const q = oneAsk('Delete it?  A Yes · B No');
  const said = (...rest) => answersGiven(log(q, ['you', 'yes'], ['claude', 'Got it.'], ...rest))[0];
  assert.deepEqual(said(['you', 'wait, no']), { 1: 'B' });
  assert.deepEqual(said(['you', 'actually no']), { 1: 'B' });
  assert.deepEqual(said(['you', 'no']), { 1: 'A' });
  assert.deepEqual(said(['claude', 'Shall I also tell David?'], ['you', 'wait, no']), { 1: 'A' });
});

test('answers to two cards at once go to each', () => {
  const talk = log(oneAsk('Send?  A Yes · B No'));
  assert.deepEqual(acrossCards(talk, '1 A, 2 B'), { own: '1 A', rest: '2 B' });
  assert.equal(acrossCards(talk, '1 A'), null);
  assert.equal(acrossCards(talk, '1 A, and tell David about 2'), null);
});

test('agreeing the way people say it is an answer', () => {
  const q = 'Merge #538?  A Yes · B No';
  for (const text of ['go ahead and merge it', 'yeah go ahead and merge it', 'ok merge it', 'merge it please', 'okay yes', 'okay go ahead', 'definitely', 'merge it']) assert.equal(heardAs(q, text), 'A', text);
  assert.equal(heardAs('Merge #538?  A Yes · B No · C Merge it Monday', 'merge it'), null);
  assert.equal(heardAs("Send them?  A Yes, but don't tell David · B No", 'send them'), null);
  for (const text of ['merge it tomorrow or not', 'ok', 'merge the other one']) assert.equal(heardAs(q, text), null, text);
});

test('both halves of "yes, today" count, or neither does', () => {
  const two = ['claude', 'Hi.\n\n**Needs you**\n1. Merge?  A Yes · B No\n2. Ship when?  A Today · B Monday'];
  const said = (text) => answersGiven(log(two, ['you', text]))[0] ?? {};
  assert.deepEqual(said('yes, today'), { 1: 'A', 2: 'A' });
  assert.deepEqual(said('no, monday'), { 1: 'B', 2: 'B' });
  assert.deepEqual(said('A, today'), { 1: 'A', 2: 'A' });
  assert.deepEqual(said('today'), { 2: 'A' });
});

const twoAsks = ['claude', 'Hi.\n\n**Needs you**\n1. Resend?  A Tonight · B Wait\n2. Storefront?  A Open a PR · B Merge'];
const heardTwo = (text) => answersGiven(log(twoAsks, ['you', text]))[0] ?? {};

test('asking about one decision keeps the answer to another', () => {
  for (const text of ['1 A, what does 2 mean?', '1 A, explain 2', '1 A, is 2 B safe?', '1 A, and 2?', '1 A. What does 2 mean?']) assert.deepEqual(heardTwo(text), { 1: 'A' }, text);
  for (const text of ['1 A, is that safe?', '1 A, is 1 safe?', '1 A, would 2 days be enough?', '1 A or 2 A?']) assert.deepEqual(heardTwo(text), {}, text);
});

test('a change of mind in the same message counts', () => {
  for (const text of ['1 A, 2 A, on second thought 2 B', '1 A, 2 A, change 2 to B']) assert.deepEqual(heardTwo(text), { 1: 'A', 2: 'B' }, text);
  for (const text of ['1 A, 2 B. Hold 2 for now', '1 A, 2 B. Actually hold on 2', '1 A, 2 B. No, not 2', '1 A, 2 B, scratch 2']) assert.deepEqual(heardTwo(text), { 1: 'A' }, text);
  assert.deepEqual(heardTwo('1 A, 2 A not 2 B'), { 1: 'A', 2: 'A' });
  assert.deepEqual(heardTwo('A for 1 and 2'), { 1: 'A', 2: 'A' });
  assert.deepEqual(heardTwo("I'll take A on 1 and B on 2"), { 1: 'A', 2: 'B' });
  const three = ['claude', 'Hi.\n\n**Needs you**\n1. Send?  A Today · B Monday\n2. Who?  A You · B David\n3. Merge?  A Yes · B No'];
  assert.deepEqual(answersGiven(log(three, ['you', '1 A 2 B 3 yes']))[0], { 1: 'A', 2: 'B', 3: 'A' });
});

test('the next message can change an answer in the words of the other option', () => {
  const q = oneAsk('Delete the old backups?  A Yes, delete them · B No, keep them');
  const then = (first, ...rest) => answersGiven(log(q, ['you', first], ['claude', 'Got it.'], ...rest))[0][1];
  for (const text of ['no, keep them', 'keep them', 'actually, keep them', "don't delete them", 'change it to B', 'make it B', 'actually B']) assert.equal(then('yes', ['you', text]), 'B', text);
  for (const text of ['no', 'yes', 'thanks', 'and what about storefront', "don't tell David", 'no problem']) assert.equal(then('yes', ['you', text]), 'A', text);
  assert.equal(then('yes', ['you', 'thanks'], ['claude', 'Sure.'], ['you', 'keep them']), 'A');
  for (const text of ['yes, just kidding', 'yes, just asking', 'A but keep them']) assert.equal(heardAs('Delete the old backups?  A Yes, delete them · B No, keep them', text), null, text);
  for (const text of ['go ahead and delete them', 'delete them now']) assert.equal(heardAs('Delete the old backups?  A Yes, delete them · B No, keep them', text), 'A', text);
});

test('its picks are the hint, and can be taken by name', () => {
  const talk = log(['claude', 'Hi.\n\n**Needs you**\n1. Send?  A Today · B Monday\n2. Who?  A You · B David\n\nMy picks: 1A, 2B']);
  assert.equal(yourPicks(talk, 'go with your picks'), '1 A, 2 B');
  assert.equal(yourPicks(talk, 'what are your picks'), 'what are your picks');
  assert.equal(sayHint(readCard(talk[0].text).asks.slice(1), { 1: 'A', 2: 'B' }), 'Tab for its pick (2 B), or ask anything');
});

test('an order is no answer A, and "oh no" changes nothing', () => {
  const q = 'When should 0.28 ship?  A Today · B Monday';
  for (const text of ['Do a first pass on the docs', 'Take a first look at pc', 'I want a nice summary of pc first']) assert.equal(heardAs(q, text), null, text);
  for (const text of ['A', 'go with A', 'A please', 'A, but tell David']) assert.equal(heardAs(q, text), 'A', text);
  const then = (text) => answersGiven(log(oneAsk('Merge it now?  A Yes · B No'), ['you', 'yes'], ['claude', 'Merged.'], ['you', text]))[0];
  assert.deepEqual(then('oh no'), { 1: 'A' });
  assert.deepEqual(then('wait, no'), { 1: 'B' });
});

test('what runs on after two answers keeps both, unless it doubts the last', () => {
  for (const text of ['1 A 2 B run the tests first', '1 A 2 B tell David', '1 A tonight, 2 B tomorrow']) assert.deepEqual(heardTwo(text), { 1: 'A', 2: 'B' }, text);
  assert.deepEqual(heardTwo('1 A 2 B sounds risky'), { 1: 'A' });
  assert.deepEqual(typedAnswers({ asks: readCard(twoAsks[1]).asks }, '1 A 2 B 3 C').picks, { 1: 'A', 2: 'B' });
});

const one = (options) => `Hi.\n\n**Needs you**\n1. Now what?  ${options}`;
const gives = (options, ...texts) => answersGiven(log(['claude', one(options)], ...texts.map((t) => ['you', t])))[0]?.[1];

test("an option's name picks it, recommended or sounding like a no", () => {
  for (const mark of [' (recommended)', ' (my pick)', ', my pick']) for (const text of ['today', 'today please']) assert.equal(gives(`A Today${mark} · B Monday`, text), 'A', mark + text);
  const merge = "A Merge it · B Don't merge · C Never";
  assert.equal(gives(merge, "don't merge"), 'B');
  assert.equal(gives(merge, 'never'), 'C');
  assert.equal(gives('A Ship · B Not yet', 'not yet'), 'B');
  assert.equal(gives('A Ship · B Wait', 'wait'), undefined);
});

const DEL = 'A Yes, delete them · B No, keep them';
test("a pick followed by another option's words, or a no that may be a yes, picks nothing", () => {
  for (const text of ['1 A, but keep them', '1 A, keep them', "don't just delete them", 'no a', 'no, please do', 'no, do that']) {
    assert.equal(gives(DEL, text), undefined, text);
    assert.deepEqual(typedAnswers(readCard(one(DEL)), text).picks, {}, text);
  }
  assert.equal(gives(DEL, '1 A, keep me posted'), 'A');
  assert.deepEqual(heardTwo('1 A. For 2, I want to think'), { 1: 'A' });
});

test('a correction changes the answer, or opens it again when it gives none', () => {
  for (const text of ['on second thought, no', 'I changed my mind, no', 'not A, B', 'oops, B', 'I meant 1 B', 'correction, 1 B', '1 should be B']) assert.equal(gives(DEL, 'yes', text), 'B', text);
  for (const text of ['I changed my mind', 'scratch that', 'never mind']) assert.equal(gives(DEL, 'yes', text), undefined, text);
  for (const text of ['oh no', 'actually, run the tests first', 'thanks']) assert.equal(gives(DEL, 'yes', text), 'A', text);
  for (const text of ['I meant 1 B', 'oops 1 B', 'correction, 1 B']) assert.deepEqual(answersGiven(log(twoAsks, ['you', '1 A, 2 B'], ['you', text]))[0], { 1: 'B', 2: 'B' }, text);
  assert.deepEqual(answersGiven(log(twoAsks, ['you', '1 A, 2 B'], ['you', '2 should be A']))[0], { 1: 'A', 2: 'A' });
});

test('a numbered no reaches the older card its number is on', () => {
  const older = ['claude', 'Hi.\n\n**Needs you**\n1. Ship?  A Yes · B No\n2. Tell David?  A Yes · B No'];
  const newer = ['claude', 'And.\n\n**Needs you**\n1. Merge?  A Yes · B No'];
  assert.deepEqual(answersGiven(log(older, newer, ['you', '1 A, 2 no'])), { 0: { 2: 'B' }, 1: { 1: 'A' } });
  assert.deepEqual(answersGiven(log(older, newer, ['you', '2 no'])), { 0: { 2: 'B' } });
  assert.deepEqual(answersGiven(log(older, newer, ['you', 'yes'])), { 1: { 1: 'A' } });
});

test('switching models or effort leaves the top lead’s question in the count', () => {
  const entries = log(['you', START], ['claude', 'ASK_USER: Ship today?']);
  const switches = ['/model sonnet', '/effort low', '/model gpt-6-luna --reasoning=low'];
  assert.equal(openCount(withSends(entries, switches, NOW), none, NOW), 1);
  assert.equal(openCount(withSends(entries, [...switches, 'Yes'], NOW), none, NOW), 0);
});
