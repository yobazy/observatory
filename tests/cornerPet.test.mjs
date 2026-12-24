import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isQuestion, petLine, petMood, petRoute, saidLaunch } from '../src/nebula/cornerPet.ts';
import { paletteAsk } from '../src/nebula/paletteAsk.ts';
import { answeredBy, answeredHere, noteIn, tuck, reopened, settle, answerTo, openIn, pickedIn, pickedWords, pickIn, picksFor, readAsks, talkingWith, withAsk, wrongPick } from '../src/nebula/petAsks.ts';

const CODEX = [
  { slug: 'gpt-6.3-astra', efforts: ['low', 'medium', 'high', 'ultra'] },
  { slug: 'gpt-6.2-astra', efforts: ['low', 'medium'] },
  { slug: 'gpt-6.2-sol', efforts: ['low', 'medium'] },
];
const targets = (over = {}) => ({
  projects: [
    { id: 'a', name: 'link-app', key: 1 },
    { id: 'b', name: 'storefront', key: 2 },
    { id: 'c', name: 'link', key: null },
  ],
  assistant: 'Lead',
  fallback: 'a',
  ...over,
});
const launch = (text) => saidLaunch(text, CODEX)?.launch ?? null;

test('an agent asked for in words is the one it starts on', () => {
  assert.deepEqual(launch('fix the login with codex'), { kind: 'codex' });
  assert.deepEqual(launch('Start a Codex Astra medium effort to improve the jaguar'), { kind: 'codex', model: 'gpt-6.3-astra', effort: 'medium' });
  assert.deepEqual(launch('tidy the docs using astra 6.2 on low.'), { kind: 'codex', model: 'gpt-6.2-astra', effort: 'low' });
  assert.deepEqual(launch('get opus to plan the launch'), { kind: 'claude', model: 'opus' });
  assert.deepEqual(launch('with sonnet on high effort, write the tests'), { kind: 'claude', model: 'sonnet', effort: 'high' });
});

test("an agent's name that isn't being asked for changes nothing", () => {
  for (const text of ['fix the copy on Claude pricing pages', 'compare codex and claude', 'get the cursor to blink', 'keep it on low', 'start a new thread']) assert.equal(launch(text), null, text);
});

test("an effort the model doesn't have, or a Codex model it doesn't know, is left out", () => {
  assert.deepEqual(launch('do it with sol on ultra'), { kind: 'codex', model: 'gpt-6.2-sol' });
  assert.equal(saidLaunch('do it with astra', []), null);
});

test('words go to the project they name, without its "in storefront,"', () => {
  assert.deepEqual(petRoute('In storefront, fix the slow page', targets(), null), { to: 'project', id: 'b', name: 'storefront', text: 'fix the slow page' });
  // Dictated, and the longer name over the one it starts with.
  assert.deepEqual(petRoute('for the link app add dark mode', targets(), null), { to: 'project', id: 'a', name: 'link-app', text: 'add dark mode' });
  assert.deepEqual(petRoute('fix the slow page in storefront with codex astra', targets(), null, CODEX), {
    to: 'project',
    id: 'b',
    name: 'storefront',
    text: 'fix the slow page in storefront with codex astra',
  });
});

test('a question goes to the assistant, anything else is an idea', () => {
  assert.deepEqual(petRoute('What needs me right now?', targets(), null), { to: 'assistant', text: 'What needs me right now?' });
  assert.deepEqual(petRoute('What if plants could text you?', targets(), null), { to: 'idea', text: 'What if plants could text you?' });
  assert.deepEqual(petRoute('a tiny weather site', targets(), null), { to: 'idea', text: 'a tiny weather site' });
  assert.equal(isQuestion('how about a garden app'), false);
  // With nobody to answer, it says so rather than start a thread.
  assert.equal(petRoute('why is the sky blue', targets({ assistant: null }), null).to, 'nobody');
  assert.equal(petRoute('  ', targets(), null).to, 'nothing');
});

test('a place picked by hand wins over the words, until it is gone', () => {
  assert.deepEqual(petRoute('in storefront, fix it', targets(), { to: 'idea' }), { to: 'idea', text: 'in storefront, fix it' });
  assert.deepEqual(petRoute('what is this', targets(), { to: 'project', id: 'a' }), { to: 'project', id: 'a', name: 'link-app', text: 'what is this' });
  assert.equal(petRoute('a tiny weather site', targets(), { to: 'project', id: 'gone' }).to, 'idea');
  assert.equal(petLine(petRoute('in storefront, fix it', targets(), null), targets()), 'Starts a task in storefront');
});

test('a command opens the place, and one that discards work goes through ⌘K', () => {
  const world = {
    projects: [{ id: 'b', name: 'storefront', machine: null }],
    threads: [{ id: 't', name: 'Refund Retries', project: 'b', projectName: 'storefront', branch: 'main', machine: null, busy: false, needsYou: false, recentAt: 0 }],
    pages: [],
    settingsTabs: [],
    settings: [],
    openThread: null,
  };
  const t = targets({ world });
  assert.deepEqual(petRoute('go to refund retries', t, null).action, { kind: 'navigate', to: { kind: 'thread', id: 't', name: 'Refund Retries' } });
  assert.deepEqual(petRoute('archive refund retries', t, null), { to: 'palette', line: 'Archive Refund Retries' });
  // "Start a task in …" is the pet's own start, so it can carry a model.
  assert.deepEqual(petRoute('start a task in storefront to fix the cart', t, null), { to: 'project', id: 'b', name: 'storefront', text: 'fix the cart' });
});

test('everyday questions go to the assistant, however they start', () => {
  const t = targets({ assistant: 'Assistant' });
  for (const q of ['can you tell me how billing is going', 'tell me what failed last night', 'should I merge cart sync?', 'any blockers?', 'do I need to review anything', 'ask the assistant how the reindex is going', 'billing ok?'])
    assert.equal(petRoute(q, t, null).to, 'assistant', q);
  for (const q of ['what if the pet could dance?', 'idea: a calmer inbox?', 'a recipe app for my mum']) assert.equal(petRoute(q, t, null).to, 'idea', q);
});

test("with the assistant's machine out of reach a question goes nowhere, not to someone else or an idea", () => {
  const t = targets({ assistant: null, away: 'pc', lead: true });
  assert.deepEqual(petRoute('what failed last night?', t, null), { to: 'away', machine: 'pc', keep: true });
  assert.deepEqual(petRoute('hello', t, { to: 'assistant' }), { to: 'away', machine: 'pc' });
  // The top lead only when it's picked by name.
  assert.deepEqual(petRoute('what failed last night?', t, { to: 'lead' }), { to: 'lead', text: 'what failed last night?' });
});

test('with its last answer on show, what you say next is to the assistant, unless it asks for a start', () => {
  const t = targets({ assistant: 'Assistant' });
  assert.equal(petRoute('the second one', t, null, [], 'assistant').to, 'assistant');
  assert.equal(petRoute('fix the cart in storefront', t, null, [], 'assistant').to, 'assistant');
  assert.equal(petRoute('what if it did both', t, null, [], 'assistant').to, 'assistant');
  // Naming an agent is asking for a thread; and the top lead's own answer is answered to it.
  assert.equal(petRoute('use codex to fix the login bug', t, null, CODEX, 'assistant').to, 'idea');
  assert.equal(petRoute('the second one', { ...t, lead: true }, null, [], 'lead').to, 'lead');
});

test('a question about a project is asked, and work in it is started', () => {
  const t = targets({ assistant: 'Assistant', lead: true });
  for (const q of ["What's failing in storefront?", 'how are things going in storefront']) assert.equal(petRoute(q, t, null).to, 'assistant', q);
  for (const q of ['can you fix the login in storefront?', 'in storefront, why does the cart fail?', 'fix the login in storefront']) assert.equal(petRoute(q, t, null).to, 'project', q);
  // Work told as "do", which isn't a question.
  assert.equal(petRoute('Do a security pass on the checkout in storefront', t, null).to, 'project');
  assert.equal(petRoute('please ask the assistant how it went', t, null).to, 'assistant');
  assert.equal(petRoute('tell the lead to fix it', t, null).to, 'lead');
  assert.equal(petRoute('ask the top lead what to do next', t, null).to, 'lead');
  assert.equal(petRoute('ask the top lead what to do next', { ...t, lead: false }, null).to, 'nobody');
});

test("a pick names the reply once its thread has moved on, so it can't answer a newer decision", () => {
  const answer = 'Two choices.\n\n**Needs you**\n1. Ship?  A Yes · B No';
  const log = [{ n: 1, kind: 'you', text: 'ship?', at: 1 }, { n: 2, kind: 'claude', text: answer, at: 2 }];
  assert.equal(picksFor(log, { answer }, '1 A'), '1 A');
  assert.equal(picksFor([...log, { n: 3, kind: 'you', text: 'and the email?', at: 3 }], { answer }, '1 A'), 'About your reply that starts "Two choices.": 1 A');
  assert.equal(picksFor([], { answer }, '1 A'), 'About your reply that starts "Two choices.": 1 A');
});

test('you are talking with who answered last, for a few minutes', () => {
  const now = 1e12;
  const a = { agentId: 'x', text: 'q', at: 0, after: 1, answer: 'Yes.', answeredAt: now - 60_000 };
  assert.equal(talkingWith([a], now), 'x');
  assert.equal(talkingWith([{ ...a, answeredAt: now - 3600_000 }], now), null);
});

test('the answer is what was said after your words, not the end of an earlier turn', () => {
  // Its machine's clock is a minute behind: found by place, not time.
  const asked = { text: 'is the build green?', at: 160_000, after: 2 };
  const busy = [
    { n: 0, kind: 'you', text: 'is the build green?', at: 20 },
    { n: 1, kind: 'claude', text: 'It was red.', at: 25 },
    { n: 2, kind: 'you', text: 'tidy the notes', at: 90 },
    { n: 3, kind: 'claude', text: 'Notes tidied.', at: 101 },
  ];
  assert.equal(answerTo(busy, asked), null);
  // Queued, it went in when that turn ended, under a held line.
  const then = [...busy, { n: 4, kind: 'you', text: '[observatory] one held\nis the build green?', at: 102 }];
  assert.equal(answerTo(then, asked), null);
  const done = [...then, { n: 5, kind: 'claude', text: 'Looking.', at: 103 }, { n: 6, kind: 'claude', text: 'Yes, all green.', at: 108 }];
  assert.equal(answerTo(done, asked), 'Yes, all green.');
  assert.equal(answerTo([...done, { n: 7, kind: 'you', text: 'thanks', at: 120 }, { n: 8, kind: 'claude', text: 'Any time.', at: 121 }], asked), 'Yes, all green.');
  // Its session started over: numbers from 0 again, so by time.
  const over = [{ n: 0, kind: 'you', text: 'is the build green?', at: 161 }, { n: 1, kind: 'claude', text: 'Green.', at: 163 }];
  assert.equal(answerTo(over, asked), 'Green.');
});

test('what you asked is kept over a restart, but a question nobody answered in half a day is let go', () => {
  const now = 1e12;
  const at = (h) => now - h * 3600e3;
  const kept = readAsks(JSON.stringify([{ agentId: 'a', text: 'old', at: at(13), after: 1 }, { agentId: 'a', text: 'answered', at: at(13), after: 1, answer: 'Yes.' }, { agentId: 'a', text: 'new', at: at(1), after: 4 }, { text: 'broken' }]), now);
  assert.deepEqual(kept.map((a) => a.text), ['answered', 'new']);
  assert.deepEqual(readAsks('{oops', now), []);
});

test('the pet shows what matters most across the threads', () => {
  assert.deepEqual(petMood({ needs: [1], done: [1, 2], working: [1] }), { mood: 'needs', count: 1 });
  assert.deepEqual(petMood({ needs: [], done: [1, 2], working: [1] }), { mood: 'ready', count: 2 });
  assert.deepEqual(petMood({ needs: [], done: [], working: [1] }), { mood: 'working', count: 1 });
  assert.deepEqual(petMood({ needs: [], done: [], working: [] }), { mood: 'idle', count: 0 });
});

test("what you say back to an answer goes to who gave it, not to a new thread", () => {
  const t = { projects: [{ id: 'sf', name: 'storefront', key: 1 }], assistant: 'Assistant', lead: true, fallback: 'sf' };
  for (const text of ['what about the other one?', 'the one in storefront', 'yes, do it in storefront', 'only the storefront ones', '1 A, 2 B']) assert.equal(petRoute(text, t, null, [], 'assistant').to, 'assistant', text);
  for (const [text, to] of [['in storefront, fix the login', 'project'], ['@storefront fix the login', 'project'], ['an idea: a tide clock', 'idea']]) assert.equal(petRoute(text, t, null, [], 'assistant').to, to, text);
  // Its machine is away: it waits, rather than start something.
  assert.equal(petRoute('1 A', { ...t, assistant: null, away: 'pc' }, null, [], 'assistant').to, 'away');
  for (const text of ['so what should I do next', "please tell me what's ready", "hey what's the status of the login fix"]) assert.equal(petRoute(text, t, null).to, 'assistant', text);
});

test('asking again never drops a question still waiting', () => {
  const a = (at, answer) => ({ agentId: 'x', text: `q${at}`, at, after: 0, ...(answer ? { answer, answeredAt: at } : {}) });
  let list = [];
  for (const x of [a(1), a(2, 'two'), a(3), a(4, 'four'), a(5)]) list = withAsk(list, x);
  assert.deepEqual(list.map((x) => [x.at, !!x.past]), [[1, false], [3, false], [4, true], [5, false]]);
  assert.equal(talkingWith([a(9)], 10), 'x');
});

test('a bare answer goes to who asked, and a plain question is never a new idea', () => {
  const t = targets({ lead: true });
  for (const text of ['1 A', 'one a', '1 A, 2 B', 'yes', 'Yes please.', 'go ahead']) {
    assert.deepEqual(petRoute(text, t, null, [], null, 'assistant'), { to: 'assistant', text, answers: true }, text);
    assert.equal(petRoute(text, t, null, [], null, 'lead').to, 'lead', text);
    assert.equal(petRoute(text, t, null).to, 'assistant', text);
  }
  for (const text of ["check what's waiting on me", "let me know what's failing", "I need to know what's failing", "hey assistant, what's failing", 'assistant, how is it going', 'have we shipped the login', 'status']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  assert.equal(petRoute('restart the assistant', t, null).settings, true);
  for (const text of ['yes or no game', 'one a day vitamin tracker', 'check in app for gyms', 'a status page for the api']) assert.equal(petRoute(text, t, null).to, 'idea', text);
});

test('picks go to the answer that offers them, and a decision left open stays', () => {
  const two = '**Two things.**\n\n**Needs you**\n\n1. Which region?  A EU · B US\n2. Ship today?  A today · B Monday';
  const a = (at, answer) => ({ agentId: 'x', text: `q${at}`, at, after: 0, answer, answeredAt: at });
  const asks = [a(1, two), a(2, 'All quiet.')];
  assert.equal(answeredBy(asks, '1 A').at, 1);
  assert.equal(answeredBy(asks, '3 A'), null);
  const after = withAsk(asks, a(3), { asked: asks[0], picks: '1 A' });
  assert.deepEqual(openIn(after[0]).map((x) => x.n), [2]);
  assert.deepEqual(after.map((x) => [x.at, !!x.past]), [[1, false], [2, true], [3, false]]);
  assert.equal(answeredBy(after, '1 B'), null);
  assert.equal(withAsk(after, a(4), { asked: after[0], picks: '2 B' }).some((x) => openIn(x).length), false);
});

test('the assistant and the top lead are known by name in the palette', () => {
  assert.deepEqual(paletteAsk('open assistant'), { who: 'assistant', ask: null });
  assert.deepEqual(paletteAsk("Ask the assistant what's failing"), { who: 'assistant', ask: "what's failing" });
  assert.deepEqual(paletteAsk('tell the top lead to ship it'), { who: 'lead', ask: 'ship it' });
  for (const text of ['open assistant settings', 'open storefront', 'ask']) assert.equal(paletteAsk(text), null, text);
});

test("an option's own words answer the one decision left, and a named project starts there", () => {
  const one = { answer: 'Ready.\n\n**Needs you**\n\n1. Say yes to the cart edit?  A Yes · B Open it first' };
  for (const [text, want] of [['yes', '1 A'], ['Yes please.', '1 A'], ['open it', '1 B'], ['1 B', '1 B'], ['no', null], ['yes but why', null]]) assert.equal(pickIn(one, text), want, text);
  const two = { answer: 'Two.\n\n**Needs you**\n\n1. Ship?  A Yes · B No\n2. Tell David?  A Yes · B No' };
  assert.equal(pickIn(two, 'yes'), null);
  assert.equal(pickIn({ ...two, given: { 1: 'A' } }, 'yes'), '2 A');
  const t = targets();
  for (const text of ['Add a dark mode to storefront', 'storefront: fix the login', 'please fix the footer on storefront', "fix storefront's footer"]) assert.equal(petRoute(text, t, null).id, 'b', text);
  assert.equal(petRoute('a storefront for my mum', t, null).to, 'idea');
});

test('small talk starts nothing, and a project named anywhere is where the task goes', () => {
  const t = targets();
  for (const text of ['Thanks', 'thank you so much!', 'Never mind', 'nevermind', 'Cancel that.']) assert.equal(petRoute(text, t, null).quiet, true, text);
  assert.equal(petRoute('thanks', t, null, [], 'assistant').quiet, true);
  assert.equal(petRoute('stop', t, null, [], 'assistant').to, 'assistant');
  for (const text of ['Storefront needs a dark mode', 'Fix the login bug in storefront', 'Check the storefront tests']) assert.equal(petRoute(text, t, null).id, 'b', text);
  for (const text of ['Show the open PRs', "I'd like a summary of today", 'Update on storefront', 'Assistant fix the login']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  for (const text of ['stop motion video app', 'hey there app', 'a storefront for my mum', 'what if storefront could talk']) assert.equal(petRoute(text, t, null).to, 'idea', text);
  for (const [text, who] of [["Can you ask the assistant what's failing", 'assistant'], ["hey assistant, what's failing", 'assistant'], ['ask the lead what to ship', 'lead']]) assert.equal(paletteAsk(text).who, who, text);
});

test('a typed answer says what it picks, and one nobody offered says why', () => {
  const a = { agentId: 'x', text: 'q', at: 1, after: 0, answer: 'Ready.\n\n**Needs you**\n\n1. Merge **it**?  A Yes · B No' };
  assert.deepEqual(pickedIn(a, 'yes'), { 1: 'A' });
  assert.equal(pickedWords(a, { 1: 'A' }), 'Merge it? Yes');
  assert.equal(wrongPick([a], '1 D'), '1 has only A and B');
  assert.equal(wrongPick([a], '1 A'), null);
  assert.equal(wrongPick([], '1 D'), null);
});

test('an answer stays one when it names a model, and the assistant is known by any wording', () => {
  const t = targets({ lead: true });
  for (const text of ['1 A, and use Opus', '1 A, 2 B with codex']) assert.equal(petRoute(text, t, null, CODEX, 'assistant', 'assistant', true).to, 'assistant', text);
  assert.equal(petRoute('yes, use opus', t, null, CODEX, null, 'assistant').to, 'assistant');
  assert.equal(petRoute('1 A, and use Opus', t, { to: 'idea' }, CODEX, 'assistant', 'assistant', true).to, 'idea');
  for (const text of ['update me', 'brief me', 'go over the open PRs', 'find out why the build failed', "good morning, what's on today", 'Update me on storefront', 'I need the status of storefront']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  for (const text of ['turn the assistant on', 'turn off the assistant', 'the assistant is stuck', "the assistant isn't answering"]) assert.equal(petRoute(text, t, null).settings, true, text);
  for (const text of ['open the assistant', 'show me the assistant']) assert.deepEqual(petRoute(text, t, null), { to: 'open', who: 'assistant' }, text);
  assert.equal(paletteAsk('text the assistant hi').ask, 'hi');
});

test('a half-wrong answer, or a yes with two to answer, is held', () => {
  const a = { agentId: 'x', text: 'q', at: 1, after: 0, answer: 'Two.\n\n**Needs you**\n\n1. Ship?  A Yes · B No\n2. Tell David?  A Yes · B No' };
  assert.equal(wrongPick([a], '1 A 2 C'), '2 has only A and B');
  assert.equal(wrongPick([a], 'yes'), 'Which one? Say 1 A or 2 A');
  for (const text of ['1 A, 2 B', 'what about 2 C']) assert.equal(wrongPick([a], text), null, text);
});

test('what you say back to its open question goes to it, and an idea still is one', () => {
  const t = targets({ lead: true });
  for (const text of ['explain that', 'wait, what does that mean', "I don't know, you choose", 'skip it', 'the second one', 'not sure']) assert.equal(petRoute(text, t, null, [], null, 'assistant').to, 'assistant', text);
  for (const text of ['a dark mode for my site', 'another idea: skip the intro', 'the first page should load faster']) assert.equal(petRoute(text, t, null, [], null, 'assistant').to, 'idea', text);
  for (const text of ['ask the lead for an update', 'ask the lead which PRs are open', "tell the lead I'm away tomorrow"]) assert.equal(petRoute(text, t, null).to, 'lead', text);
  assert.equal(petRoute("message the assistant what's up", t, null).to, 'assistant');
  assert.equal(petRoute('ask lead gen people what they need', t, null).to, 'assistant');
  const a = { agentId: 'x', text: 'q', at: 1, after: 0, answer: 'Two.\n\n**Needs you**\n\n1. Ship?  A Tonight · B Monday\n2. Tell David?  A Yes · B No' };
  assert.equal(pickIn(a, 'tonight'), '1 A');
  assert.equal(pickedWords(a, { 1: 'decline' }), 'Ship? Declined');
});

test('the pet reads an answer in words as the chat does, and few words with its question up are for it', () => {
  const ask = (answer) => ({ agentId: 'x', text: 'q', at: 1, after: 0, answer: `Hi.\n\n**Needs you**\n\n${answer}` });
  const who = ask('1. Who should get it?  A You · B You and David');
  const two = ask('1. Send when?  A Tonight · B Monday\n2. Merge it?  A Yes · B No');
  assert.equal(pickIn(who, 'go with you and David please'), '1 B');
  assert.equal(pickIn(who, 'just you'), '1 A');
  for (const text of ['1 tonight, 2 yes', 'first one tonight, second one yes']) assert.equal(pickIn(two, text), '1 A, 2 A', text);
  assert.equal(pickIn(two, 'second one yes'), '2 A');
  assert.equal(pickIn(two, '1 a day is fine'), null);
  const t = targets({ lead: true });
  assert.equal(petRoute('maybe David only', t, null, [], null, 'assistant').to, 'assistant');
  assert.equal(petRoute('a recipe app', t, null, [], null, 'assistant').to, 'idea');
  assert.equal(petRoute('maybe David only', t, null).to, 'assistant');
  for (const text of ['Stop fix-login', 'Status update please', "Morning, what's on today", "I'm wondering whether we should merge", 'Remember that I prefer short replies']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  assert.equal(petRoute('a stop motion video of a cat', t, null).to, 'idea');
});

test('a question answered in the chat is gone from the pet, and an answer given there can be changed', () => {
  const answer = 'Two.\n\n**Needs you**\n1. Merge it?  A Yes · B No\n2. Ship?  A Today · B Monday';
  const a = { agentId: 'x', text: 'q', at: 1000, after: 0, answer };
  const left = (open) => settle([a], () => ({ at: 9, questions: open.length ? [{ text: answer, open }] : [] }));
  assert.deepEqual(openIn(left([2])[0]).map((x) => x.n), [2]);
  assert.deepEqual(openIn(left([])[0]), []);
  assert.equal(answeredBy(left([]), 'yes'), null);
  // Not by a reply from before it, nor one not read yet.
  assert.equal(settle([a], () => ({ at: 0, questions: [] }))[0], a);
  assert.equal(settle([a], () => null)[0], a);
  const older = { ...a, at: 1, answer: 'Older.\n\n**Needs you**\n1. Who gets it?  A You · B David' };
  const list = withAsk([older, a], { agentId: 'x', text: '1 A', at: 2000, after: 1 }, { asked: a, picks: '1 A' });
  const mine = list.find((x) => x.at === 1000);
  assert.deepEqual(answeredHere(mine), [{ n: 1, text: 'Yes' }]);
  // "1 B" corrects it, and isn't taken for the older question's.
  const again = reopened(list, '1 B', null);
  assert.equal(answeredBy(again, '1 B').at, 1000);
  const fixed = withAsk(list, { agentId: 'x', text: '1 B', at: 3000, after: 2 }, { asked: again.find((x) => x.at === 1000), picks: '1 B' });
  assert.equal(fixed.find((x) => x.at === 1000).given[1], 'B');
  assert.equal(reopened(list, 'what now', null)[0], list[0]);
});

test('a word about work there already is goes to the assistant', () => {
  const t = targets({ lead: true });
  for (const text of ['merge the login fix', 'approve the login fix', 'keep going', 'make a note that the client prefers blue', 'add to my list: buy milk', 'add milk to my list', 'review the open PRs']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  for (const text of ['a way to merge two PDFs in the browser', 'a review site for cafes']) assert.equal(petRoute(text, t, null).to, 'idea', text);
});

test("the pet sends your note with the pick, and yes is to the newest question", () => {
  const ask = (answer, at) => ({ agentId: 'x', text: 'q', at, after: 0, answer: `Hi.\n\n**Needs you**\n\n${answer}` });
  const who = ask('1. Who should get it?  A You · B You and David', 1);
  const both = '1. Publish?  A Yes · B No';
  assert.equal(pickIn(who, '1 B but check with David first'), '1 B, but check with David first');
  assert.deepEqual(pickedIn(who, '1 B but check with David first'), { 1: 'B' });
  assert.equal(pickIn(who, 'A but squash it first'), '1 A, but squash it first');
  assert.equal(answeredBy([ask(both, 1), ask(both, 2)], 'yes').at, 2);
  const t = targets({ lead: true });
  for (const text of ['Go ahead and merge 523', 'Okay, merge them both', "See what's failing", 'Check PR 523', 'Explain the last PR', 'Recap', 'Continue', "Don't merge 523 yet"]) assert.equal(petRoute(text, t, null).to, 'assistant', text);
});

test('a correction still finds what you answered once it has been replied to', () => {
  const card = (q, at, more = {}) => ({ agentId: 'x', text: 'q', at, answeredAt: at, after: 0, answer: `Hi.\n\n**Needs you**\n1. ${q}  A Yes · B Open it first`, ...more });
  const done = card('Edit the cart?', 1000, { past: true, given: { 1: 'A' } });
  const [kept] = tuck([done], 'x', 2000);
  assert.equal(kept.tucked, true);
  assert.deepEqual(tuck([done], 'x', 1000 + 11 * 60_000), []);
  const other = card('Who gets it?', 5000);
  const again = reopened([kept, other], 'actually 1 B', null);
  assert.equal(answeredBy(again, 'actually 1 B').at, 1000);
  assert.equal(again[0].tucked, false);
  // Not a correction: the open one's.
  assert.equal(answeredBy(reopened([kept, other], '1 B', null), '1 B').at, 5000);
});

test('a plain yes has no note, a question is no answer, and a model named in an answer is one', () => {
  const a = { agentId: 'x', text: 'q', at: 1, after: 0, answer: 'Hi.\n\n**Needs you**\n1. Do it?  A Yes · B Open it first' };
  for (const text of ['yes', 'yes please', 'open it']) assert.deepEqual([pickIn(a, text) !== null, noteIn(a, text)], [true, ''], text);
  assert.equal(pickIn(a, 'yes?'), null);
  const t = targets({ lead: true });
  assert.equal(petRoute('use opus', t, null, [], null, 'assistant').to, 'assistant');
  for (const text of ['update', 'publish the phone update', 'rebase the open PRs', 'clean up the merged worktrees', 'quick question, did the phone update go out', "ping me when it's done", 'help']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
});

test('a bare yes is for the last thing its thread said, not an older question', () => {
  const now = Date.now();
  const old = { agentId: 'a', text: "what's waiting?", at: now - 300_000, after: 1, answeredAt: now - 290_000, answer: 'One thing.\n\n**Needs you**\n1. Merge #538?  A Yes · B No' };
  const since = { agentId: 'a', text: 'how is the phone update?', at: now - 60_000, after: 3, answeredAt: now - 50_000, answer: 'It is built. Shall I publish it?' };
  for (const text of ['yes', 'yes please', 'no', 'go ahead', 'sure', 'do it']) {
    assert.equal(answeredBy([old, since], text), null, text);
    assert.equal(answeredBy(settle([old], () => ({ at: now / 1000, text: since.answer, questions: [{ text: old.answer, open: [1] }] })), text), null, text);
    assert.ok(answeredBy([old], text), text);
  }
  assert.equal(answeredBy([old, since], '1 A').at, old.at);
  assert.equal(wrongPick([old, since], 'yes'), null);
});

test('what tells it to do something is for the assistant, and an agent can be named before its project', () => {
  const t = targets({ lead: true });
  for (const text of ["please merge everything that's ready", "let's merge everything that's green", 'delete the merged branches', 'find the thread about pricing', 'run the tests', 'rebuild the pc serve']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  for (const text of ['build a tracker for runs', 'an app that finds the best run']) assert.equal(petRoute(text, t, null).to, 'idea', text);
  assert.equal(saidLaunch('start codex on parlance')?.launch.kind, 'codex');
  assert.equal(saidLaunch("on Claude's homepage"), null);
});

test('with an assistant on, everyday requests are its, and new things to make are ideas', () => {
  const t = targets({ lead: true });
  for (const text of ['Walk me through what happened today', 'clean up merged branches', 'hold off on merging', 'help me decide what to do next', 'let me see the open PRs', 'plan my day', "thanks, what's next", 'restart the phone app']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  for (const text of ['build me a recipe finder', 'an app that finds runs', 'what if threads had moods', 'the cart should keep its items', 'idea: a map of everything']) assert.equal(petRoute(text, t, null).to, 'idea', text);
  assert.equal(petRoute('dark mode everywhere', { ...t, assistant: null }, null).to, 'idea');
});

test('the choice its own rules tell it to ask with is one you can answer', () => {
  const rules = readFileSync(new URL('../src-tauri/src/assistant/CLAUDE.md', import.meta.url), 'utf8');
  const line = /\("(1\. [^"]+)"\)/.exec(rules)[1];
  const a = { agentId: 'x', text: 'q', at: 1, after: 0, answer: `0.28 is ready.\n\n${line}` };
  assert.equal(openIn(a).length, 1);
  assert.equal(pickIn(a, 'today'), '1 A');
  // A list that only explains, or a long reply, asks nothing.
  assert.equal(openIn({ ...a, answer: 'Done:\n1. Ship A today\n2. Name B' }).length, 0);
  assert.equal(noteIn(a, 'B please'), '');
});

test('one yes among other options takes plain agreement', () => {
  const a = { agentId: 'x', text: 'q', at: 1, after: 0, answer: 'Hi.\n\n**Needs you**\n1. Make the cart edit?  A Yes · B Open it first' };
  for (const text of ['yes', 'go ahead', 'do it']) assert.equal(pickIn(a, text), '1 A', text);
  assert.equal(pickIn(a, 'no'), null);
});

test('orders and notes that name a project go to the assistant, and work there is still a task', () => {
  const t = targets({ lead: true });
  for (const text of ['Merge the storefront PR', 'Make a note that storefront ships Friday', "Don't touch storefront tonight", "Ask the storefront lead what's next", 'What about tomorrow?', 'What about the other PRs?']) assert.equal(petRoute(text, t, null).to, 'assistant', text);
  for (const text of ['Fix the login bug in storefront', "in storefront, don't cache the cart"]) assert.equal(petRoute(text, t, null).to, 'project', text);
  assert.equal(petRoute('what about a dark mode', t, null).to, 'idea');
});

test('an answer can be corrected after you ask something else, on its own card', () => {
  const now = Date.now();
  const open = { agentId: 'x', text: 'q', at: now - 90_000, after: 0, answeredAt: now - 90_000, answer: 'Hi.\n\n**Needs you**\n1. Who should get it?  A You · B David' };
  const card = { agentId: 'x', text: 'q2', at: now - 60_000, after: 1, answeredAt: now - 60_000, answer: 'Two.\n\n**Needs you**\n1. Merge it?  A Yes · B No\n2. Tell David?  A Yes · B No' };
  let list = withAsk([open, card], { agentId: 'x', text: '1 A', at: now - 50_000, after: 2 }, { asked: card, picks: '1 A' });
  list = tuck(list.map((x) => (x.text === '1 A' ? { ...x, answer: 'Done.', answeredAt: now - 45_000 } : x)), 'x', now - 45_000);
  const two = list.find((x) => x.text === 'q2');
  list = withAsk(list, { agentId: 'x', text: '2 B', at: now - 40_000, after: 3 }, { asked: two, picks: '2 B' });
  list = tuck(list.map((x) => (x.text === '2 B' ? { ...x, answer: 'Fine.', answeredAt: now - 35_000 } : x)), 'x', now - 35_000);
  list = withAsk(list, { agentId: 'x', text: 'anything failing?', at: now - 20_000, after: 5 });
  for (const text of ['actually 1 B', 'actually 2 A']) assert.equal(answeredBy(reopened(list, text, null).filter((a) => !a.tucked), text)?.text, 'q2', text);
});

test('"no, make that B" just after answering goes as you said it, and never answers an older question still open', () => {
  const now = Date.now();
  const older = { agentId: 'x', text: 'q', at: now - 90_000, after: 0, answeredAt: now - 90_000, answer: 'Hi.\n\n**Needs you**\n1. Who should get it?  A You · B You and David · C Nobody' };
  const card = { agentId: 'x', text: 'q2', at: now - 60_000, after: 1, answeredAt: now - 60_000, answer: 'Two.\n\n**Needs you**\n1. Say yes to the cart edit?  A Yes · B Open it first' };
  const said = (reply) => {
    const list = withAsk([older, card], { agentId: 'x', text: '1 A', at: now - 50_000, after: 2 }, { asked: card, picks: '1 A' });
    return reply === undefined ? list : tuck(list.map((x) => (x.text === '1 A' ? { ...x, answer: reply, answeredAt: now - 45_000 } : x)), 'x', now - 45_000);
  };
  const picks = (list, text) => {
    const own = reopened(list, text, null).filter((a) => !a.tucked);
    const a = answeredBy(own, text);
    return a && [a.text, pickIn(a, text)];
  };
  for (const list of [said(), said('Done.'), said('Done. Shall I tell David?')])
    for (const text of ['no make that B', 'No, make that B.', 'no, B', 'actually B', 'sorry, I meant B', 'change it to B', 'not A, B', 'no, make that B please', 'ok no make that B', 'no, go with B', 'no, I want B', 'no, make that C']) assert.equal(picks(list, text), null, text);
  // With its number it's that answer that's changed.
  assert.deepEqual(picks(said('Done.'), 'actually 1 B'), ['q2', 'actually 1 B']);
  // What came back asks something of its own: it's to that.
  const asks = said('Done.\n\n**Needs you**\n1. Ship when?  A Today · B Monday');
  assert.equal(picks(asks, 'no, B')[0], '1 A');
  assert.equal(picks(asks, 'no, make that B')[0], '1 A');
});

test('words that could be to something else change no answer', () => {
  const now = Date.now();
  const card = (asks, more) => ({ agentId: 'x', text: 'q', at: now - 60_000, after: 0, answeredAt: now - 60_000, answer: `Hi.\n\n**Needs you**\n${asks}`, ...more });
  const answered = (asks, pick, reply) => {
    const c = card(asks);
    return withAsk([c], { agentId: 'x', text: pick, at: now - 50_000, after: 2 }, { asked: c, picks: pick }).map((x) => (x.text === pick ? { ...x, answer: reply, answeredAt: now - 45_000 } : x));
  };
  const picks = (list, text) => {
    const a = answeredBy(reopened(list, text, null).filter((x) => !x.tucked), text);
    return a && [a.text, pickIn(a, text)];
  };
  const trees = '1. Delete the 12 worktrees?  A No, keep them · B Yes, delete all 12';
  // It asked in plain words: nothing here is changed, by words or by letter.
  const plain = answered(trees, '1 A', 'Kept. Want me to publish the release then?');
  for (const text of ['actually go ahead', 'actually yes', 'actually, sure', 'wait, yes', 'no, make that B', 'make it B']) assert.equal(picks(plain, text), null, text);
  // It asked with letters: "make it B" is to that.
  const named = answered(trees, '1 A', 'Kept.\n\n**Needs you**\n1. Which name?  A main · B next');
  for (const text of ['make it B', 'no, make that B', 'make it next']) assert.equal(picks(named, text)?.[0], '1 A', text);
  // It asked nothing: nothing changes, by letter either.
  const kept = answered(trees, '1 A', 'Kept.');
  for (const text of ['actually yes', "actually don't", 'actually go ahead', 'make it B', 'no, make that B']) assert.equal(picks(kept, text), null, text);
  // Agreement goes as you said it.
  for (const text of ["that's fine", 'ok', 'the first one', "I'd say yes"]) assert.equal(pickIn(card('1. Change the headline?  A Yes, change it · B No, it\'s fine'), text), null, text);
});

test('a plain errand is the assistant\'s to keep; work in a project and something to make go where they did', () => {
  const t = { ...targets(), assistant: 'Assistant' };
  for (const text of ['I should call mum tonight', 'The invoices should go out Friday', 'make a plan for tomorrow', 'a reminder to renew the domain', 'I need to email Sam tomorrow', 'make a shopping list', 'so I should book the dentist'])
    assert.equal(petRoute(text, t, null).to, 'assistant', text);
  for (const text of ['I should really build a recipe finder', 'I could write a CLI that sorts photos', 'I should have a dashboard for my finances', 'a reminder app', 'a reminder that nags until you answer', 'a list of birds you can swipe through', 'a todo list that sorts itself', 'the calendar should highlight today', 'something that could tell me what to eat tonight', 'the cart should keep its items', 'I should call it a tracker app', 'what if invoices could go out on Friday'])
    assert.equal(petRoute(text, t, null).to, 'idea', text);
  // Naming a project starts a task there, with the assistant's machine away too.
  for (const text of ['I should add dark mode to the storefront', 'I need to fix the checkout in storefront', 'make a plan to migrate storefront to Postgres', 'the tests in storefront should run tonight', 'I need to email the storefront client tomorrow'])
    for (const at of [t, { ...t, assistant: null, away: 'pc' }]) assert.equal(petRoute(text, at, null).to, 'project', text);
  // Nobody on to keep it: an idea, as before.
  assert.equal(petRoute('I should call mum tonight', { ...t, assistant: null }, null).to, 'idea');
});

test('while its machine is away what stands on its own can wait for the assistant; an answer to something never does', () => {
  const t = targets({ assistant: null, away: 'pc', lead: true });
  const keeps = (text, picked = null, talking = null, asking = null, answering = false) => petRoute(text, t, picked, [], talking, asking, answering);
  const it = { to: 'assistant' };
  for (const text of ['what failed last night?', 'merge the login fix', 'remind me to send the invoices', 'explain why the build broke', 'both PRs need a review', 'hold off on merging anything tonight', 'No tests ran last night, why?'])
    for (const asking of [null, 'assistant']) assert.equal(keeps(text, it, null, asking).keep, true, text);
  const answers = ['1 A', 'yes', 'no, make that B', 'make that B', 'actually, 1 B', '1 A, and tell me why', '1 A but only the EU', '1 yes, 2 no', 'B', 'option B', 'go with B', 'I pick B', 'B please', 'not A', '2',
    'yes please merge it', 'yeah go for it', 'nah', 'approved', 'do both', 'first one', 'the second one', 'the second one please', 'that one', 'the blue one', 'up to you', 'merge it', 'continue'];
  for (const text of answers) for (const picked of [null, it]) for (const talking of [null, 'assistant']) assert.ok(!keeps(text, picked, talking).keep, text);
  assert.ok(!keeps('merge the login fix?', it, null, null, true).keep);
  // Only the box that has them wait says so: Home and the phone don't.
  assert.match(petLine(keeps('what failed last night?'), t, true), /goes to the assistant when it's back/);
  assert.equal(petLine(keeps('what failed last night?'), t), "pc can't be reached, so the assistant can't answer");
});

test('what waits for the assistant goes once, in order, and asks first when it may have gone or is old', async () => {
  const { cutOffIn, heldState, heldText, nextHeld, readHeld } = await import('../src/nebula/heldAsks.ts');
  const now = Date.now();
  const h = (id, over = {}) => ({ id, text: `q ${id}`, at: now - 1000, ...over });
  const [a, b] = [h('a'), h('b')];
  assert.equal(nextHeld([a, b], 'me', now).id, 'a');
  // One at a time, whichever window sends it.
  for (const by of ['me', 'other']) assert.equal(nextHeld([h('a', { going: { by, at: now - 5000 } }), b], 'me', now), null);
  // Cut off as it went: never sent again by itself, and the next goes once that's known.
  const cut = h('a', { going: { by: 'before', at: now - 5000 } });
  assert.equal(cutOffIn([cut, b], 'me', now), 55_000);
  assert.equal(cutOffIn([a, b], 'me', now), null);
  assert.equal(heldState(cut, 'me', now + 55_000), 'unsure');
  assert.equal(heldState(cut, 'me', now - 60_000), 'unsure', 'the clock set back');
  assert.equal(nextHeld([cut, h('c', { failed: 'no' }), h('d', { at: now - 13 * 3600_000 }), b], 'me', now + 55_000).id, 'b');
  assert.equal(heldState(h('d', { at: now - 13 * 3600_000 }), 'me', now), 'old');
  assert.match(heldText(a), /^Written .+, while you couldn't be reached, so it isn't an answer to anything you've asked since:\n\nq a$/);
  assert.deepEqual(readHeld('{'), []);
  assert.deepEqual(readHeld(JSON.stringify([a, { id: 1 }, null])), [a]);
});
