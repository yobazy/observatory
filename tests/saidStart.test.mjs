import test from 'node:test';
import assert from 'node:assert/strict';
import { saidStart } from '../src/nebula/saidStart.ts';
import { homeRoute } from '../src/nebula/homeRoute.ts';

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
