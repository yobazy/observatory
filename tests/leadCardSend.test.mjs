// Answering a lead's card in Decisions, through the app's own runners: each
// answer goes to its question on the lead's desk, never as "1 A".
import test from 'node:test';
import assert from 'node:assert/strict';
import { settled, start, until } from './support/leadApp.mjs';

const ASKED = 'QUESTION Cart retries: Stop after three tries? | A Stop | B Keep trying\nQUESTION Refunds: From whom? | A Support | B No reply';
const ANSWER = { picks: {}, draft: '', skipped: [], seen: {} };

/** The app with that desk, its card and what was typed to the lead. */
async function asked() {
  const app = await start();
  const { m, log } = app;
  log.push({ n: 1, kind: 'claude', text: ASKED, at: Date.now() / 1000 });
  app.put('L', { status: 'finished', status_changed_at: Date.now() - 60_000 });
  await settled();
  m.noteDesk('L', log);
  return { app, m, card: () => m.leadWaiting(m.getState().agents.L, m.waitingOnYou(m.deskRecord('L'), false).open), typed: () => app.went('send_input').map((a) => a.data).join('') };
}

test('an answer goes to the lead by its question\'s name, and only that question leaves its card', async () => {
  const { m, card, typed } = await asked();
  await m.sendLeadCard(card(), { ...ANSWER, picks: { 2: 'B' } });
  await until(() => typed().includes('the user answered'));
  assert.match(typed(), /\[observatory\] the user answered "Refunds": B, No reply \(your question: From whom\?\)/);
  assert.doesNotMatch(typed(), /\b[12] [AB]\b/);
  assert.deepEqual(card().lead.questions.map((q) => q.name), ['Cart retries']);
  await m.sendLeadCard(card(), { ...ANSWER, picks: { 1: 'A' } });
  assert.equal(card(), null);
});

test('words that answer nothing go as your own message, and the questions stay', async () => {
  const { m, card, typed } = await asked();
  const plan = await m.sendLeadCard(card(), { ...ANSWER, draft: 'yes, sounds good' });
  await settled();
  assert.equal(plan.answers.length, 0);
  assert.match(typed(), /yes, sounds good/);
  assert.doesNotMatch(typed(), /\[observatory\] the user answered/);
  assert.equal(card().card.asks.length, 2);
});

test('one that did not go leaves its questions open', async () => {
  const { app, m, card } = await asked();
  app.refuse = (cmd) => cmd === 'send_input';
  await assert.rejects(m.sendLeadCard(card(), { ...ANSWER, picks: { 1: 'A', 2: 'A' } }));
  assert.equal(card().card.asks.length, 2);
});
