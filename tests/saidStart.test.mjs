import test from 'node:test';
import assert from 'node:assert/strict';
import { saidStart } from '../src/nebula/saidStart.ts';
import { homeRoute } from '../src/nebula/homeRoute.ts';
import { readsEvenly } from './support/speed.mjs';

const CODEX = [{ slug: 'gpt-6.3-astra', efforts: ['low', 'medium', 'high'] }];
const CLAUDE = [
  { id: 'opus', name: 'Opus 5.6', line: '', efforts: ['low', 'high', 'xhigh', 'max'], older: false },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', line: '', efforts: ['low', 'high'], older: true },
];
const said = (text) => saidStart(text, CODEX, CLAUDE);

test('a model and effort said with the task are what it starts on', () => {
  assert.deepEqual(said('fix the login with opus on high'), { kind: 'claude', model: 'opus', effort: 'high' });
  assert.deepEqual(said('use codex astra on low effort to tidy the docs'), { kind: 'codex', model: 'gpt-6.3-astra', effort: 'low' });
  assert.deepEqual(said('Fix the cart badge, sonnet max'), { kind: 'claude', model: 'sonnet', effort: 'max' });
  assert.deepEqual(said('Opus, extra high. Fix the cart badge'), { kind: 'claude', model: 'opus', effort: 'xhigh' });
  assert.deepEqual(said('Opus extra high: fix the cart badge'), { kind: 'claude', model: 'opus', effort: 'xhigh' });
});

test('an effort said alone leaves the agent and model as they are', () => {
  assert.deepEqual(said('rename the button on low effort'), { effort: 'low' });
  assert.deepEqual(said('plan the launch with maximum thinking'), { effort: 'max' });
});

test('a version named is that one when the CLI has it, else the latest', () => {
  assert.equal(said('fix it with opus 5.5').model, 'claude-opus-5-5');
  assert.equal(said('fix it with opus 4.1').model, 'opus');
});

test('words that only mention a model, a level or an agent ask for nothing', () => {
  for (const s of ['the app dies on low battery', 'show the high effort badge', 'compare opus and sonnet on the pricing page', 'Cursor: wrong shape over links', 'Codex: the row says Thinking for ever', "fix the login, don't use opus", 'opus', 'support maximum width'])
    assert.equal(said(s), null, s);
});

test('words to think with start a chat, unless they name a project', () => {
  const ps = ['storefront', 'docs'].map((id) => ({ id, name: id, about: '', threads: [], at: 0 }));
  const t = { projects: ps.map((p) => ({ id: p.id, name: p.name, key: null })), assistant: 'the assistant', fallback: null };
  const to = (s) => homeRoute(s, t, ps).to;
  for (const s of ["let's brainstorm names for the newsletter", 'Brain dump: the week got away from me', 'I just want to think out loud about pricing', 'ok, help me think through the move', 'brain dump\n- one\n- two']) assert.equal(to(s), 'chat', s);
  assert.equal(to("let's brainstorm the storefront header"), 'project');
  for (const s of ['the chat bubble is cut off', 'add a brainstorm button', 'start a chat widget in docs']) assert.notEqual(to(s), 'chat', s);
  // A pick by hand still wins.
  assert.equal(homeRoute("let's brainstorm names", t, ps, { to: 'project', id: 'docs' }).to, 'project');
});

test('mentions of an agent, model or level in a task are not requests', () => {
  for (const s of [
    "users can't log in with Cursor.", 'write docs on how to use codex.', 'make the hero more readable on Sonnet.', 'add to the menu: opus, sonnet', 'rename the poem page, haiku',
    'show a warning when running on low thinking', 'Test on max effort mode is broken', 'the slider at high effort crashes', 'fix the crash on low effort',
    'fix it without using opus', "don't stop on low effort", 'never start it on opus', 'check that sync works with codex', 'offer it with opus and sonnet as choices',
    'the text jumps when typing with the cursor', 'paginate it using a cursor',
  ])
    assert.equal(said(s), null, s);
});

test('it is asked for however it is said', () => {
  const sonnetLow = { kind: 'claude', model: 'sonnet', effort: 'low' };
  for (const s of ['fix the badge with Sonnet, on low effort', 'fix the badge with Sonnet 5.6 on low effort please', 'Use sonnet on low and fix the badge', 'Please use Sonnet, low effort. Fix the badge', 'Fix the badge that does not show with sonnet on low effort', 'With the sonnet model on low effort, fix the badge'])
    assert.deepEqual(said(s), sonnetLow, s);
  const opus = { kind: 'claude', model: 'opus' };
  for (const s of ['fix the badge with opus please', 'use opus for this one', 'Use Opus and fix the badge', 'fix the badge with opus and update the tests', 'can you use opus to fix the badge', 'fix the badge with opus, high contrast mode too', 'run it on opus', 'use opus for the refactor', "fix the badge with opus because it's hard"])
    assert.deepEqual(said(s), opus, s);
  for (const s of ['rename the button, low effort', 'low effort: rename the button', 'Use low effort and rename the button']) assert.deepEqual(said(s), { effort: 'low' }, s);
  assert.deepEqual(said('fix the badge with codex'), { kind: 'codex' });
  assert.deepEqual(said('tidy it with gpt 6.3 astra on high'), { kind: 'codex', model: 'gpt-6.3-astra', effort: 'high' });
});

test('a task about chats or brainstorming is a task', () => {
  const ps = ['storefront', 'docs'].map((id) => ({ id, name: id, about: '', threads: [], at: 0 }));
  const t = { projects: ps.map((p) => ({ id: p.id, name: p.name, key: null })), assistant: 'the assistant', fallback: null };
  for (const s of ['new chat button is misaligned', 'brainstorm button does nothing on tap', 'Brainstorming page crashes on load', 'brain dump screen loses text on rotate', 'just chat button overlaps the mic', 'start a chat widget', 'can we chat with support from the app? add that'])
    assert.notEqual(homeRoute(s, t, ps).to, 'chat', s);
  for (const s of ['brainstorm', 'brainstorm names for the newsletter', 'new chat', 'brain dump about the move', "let's chat", 'can we talk about pricing?']) assert.equal(homeRoute(s, t, ps).to, 'chat', s);
});

test('a paste full of blank lines is read at once', () => {
  const paste = (n) => `use opus${'\n'.repeat(n)}${' '.repeat(n)}`;
  assert.deepEqual(said(paste(20_000)), { kind: 'claude', model: 'opus' });
  readsEvenly(said, paste, 20_000);
});
