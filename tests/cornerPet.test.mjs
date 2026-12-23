import test from 'node:test';
import assert from 'node:assert/strict';
import { answerTo, isQuestion, petLine, petMood, petRoute, saidLaunch } from '../src/nebula/cornerPet.ts';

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
  // With no assistant running, a question still gets a thread to answer it.
  assert.equal(petRoute('why is the sky blue', targets({ assistant: null }), null).to, 'idea');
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

test('the answer is what was said after your words, not the end of an earlier turn', () => {
  const asked = { text: 'is the build green?', at: 100 };
  const busy = [
    { kind: 'you', text: 'is the build green?', at: 20 },
    { kind: 'claude', text: 'It was red.', at: 25 },
    { kind: 'you', text: 'tidy the notes', at: 90 },
    { kind: 'claude', text: 'Notes tidied.', at: 101 },
  ];
  assert.equal(answerTo(busy, asked), null);
  // Queued, it went in when that turn ended, under a held line.
  const then = [...busy, { kind: 'you', text: '[observatory] one held\nis the build green?', at: 102 }];
  assert.equal(answerTo(then, asked), null);
  const done = [...then, { kind: 'claude', text: 'Looking.', at: 103 }, { kind: 'claude', text: 'Yes, all green.', at: 108 }];
  assert.equal(answerTo(done, asked), 'Yes, all green.');
  assert.equal(answerTo([...done, { kind: 'you', text: 'thanks', at: 120 }, { kind: 'claude', text: 'Any time.', at: 121 }], asked), 'Yes, all green.');
});

test('the pet shows what matters most across the threads', () => {
  assert.deepEqual(petMood({ needs: [1], done: [1, 2], working: [1] }), { mood: 'needs', count: 1 });
  assert.deepEqual(petMood({ needs: [], done: [1, 2], working: [1] }), { mood: 'ready', count: 2 });
  assert.deepEqual(petMood({ needs: [], done: [], working: [1] }), { mood: 'working', count: 1 });
  assert.deepEqual(petMood({ needs: [], done: [], working: [] }), { mood: 'idle', count: 0 });
});
