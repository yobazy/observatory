import test from 'node:test';
import assert from 'node:assert/strict';
import { readCard, suggested } from '../src/nebula/replycard.ts';
import { askHash } from '../src/nebula/askVersions.ts';
import { canConfirm, withPreselect } from '../src/nebula/confirmPick.ts';

const options = (text) => readCard(`**Needs you**\n${text}`).asks[0].options;

test('an option splits into its label and what picking it does at the first dash or colon', () => {
  assert.deepEqual(options('1. Ship it?  A — Ship today: tag and publish now · B Monday'), [
    { letter: 'A', label: 'Ship today', detail: 'tag and publish now' },
    { letter: 'B', label: 'Monday' },
  ]);
  assert.deepEqual(options('1. Merge it?  A Merge then - once e2e is green · B Wait — leave it open'), [
    { letter: 'A', label: 'Merge then', detail: 'once e2e is green' },
    { letter: 'B', label: 'Wait', detail: 'leave it open' },
  ]);
});

test('an indented line under an option on a line of its own is its detail', () => {
  const card = readCard('**Needs you**\n1. Ship it?\n   - A Ship today\n     tag and publish now\n     with the notes\n   - B Monday\n\n🟠 Keep open: waiting on 1');
  assert.equal(card.asks[0].text, 'Ship it?');
  assert.deepEqual(card.asks[0].options, [
    { letter: 'A', label: 'Ship today', detail: 'tag and publish now with the notes' },
    { letter: 'B', label: 'Monday' },
  ]);
});

test('an option whose label part is 60 characters or more stays whole', () => {
  const long = 'Fold every earlier decision into the newest reply and close them';
  assert.deepEqual(options(`1. Tidy up?  A ${long} — tidier · B leave them`), [
    { letter: 'A', label: `${long} — tidier` },
    { letter: 'B', label: 'leave them' },
  ]);
  // Its indented line reads as it did before: with the question.
  const card = readCard(`**Needs you**\n1. Tidy up?\n   - A ${long}\n     tidier\n   - B leave them`);
  assert.equal(card.asks[0].text, 'Tidy up? tidier');
  assert.deepEqual(card.asks[0].options[0], { letter: 'A', label: long });
});

test('a dash or colon inside brackets, quotes or code is part of the label', () => {
  assert.deepEqual(options('1. Which stub?  A admit one (a stub: "DOORS 10 PM") · B "Doors: 10" · C `make: all`'), [
    { letter: 'A', label: 'admit one (a stub: "DOORS 10 PM")' },
    { letter: 'B', label: '"Doors: 10"' },
    { letter: 'C', label: '`make: all`' },
  ]);
});

test('a dash that only marks the pick leaves the option whole, and it stays the pick', () => {
  const card = readCard('**Needs you**\n1. Ship it?  A today — recommended · B Monday');
  assert.deepEqual(card.asks[0].options[0], { letter: 'A', label: 'today — recommended' });
  assert.deepEqual(suggested(card), { 1: 'A' });
});

test("a pick the reply marks in an option's detail still counts as its pick", () => {
  const card = readCard('**Needs you**\n1. Ship it?  A Ship today — tag it now (recommended) · B Monday — after the review');
  assert.deepEqual(card.asks[0].options[0], { letter: 'A', label: 'Ship today', detail: 'tag it now (recommended)' });
  assert.deepEqual(suggested(card), { 1: 'A' });
});

test('a decision asked again with a different detail is a new version of it', () => {
  const was = readCard('**Needs you**\n1. Ship it?  A Ship today — tag it now · B Monday').asks[0];
  const now = readCard('**Needs you**\n1. Ship it?  A Ship today — tag it and email the list · B Monday').asks[0];
  assert.notEqual(askHash(was), askHash(now));
});

const card = readCard('**Needs you**\n1. Ship it?  A today · B Monday\n2. Tag it?  A yes · B no');

test('with preselect off nothing is picked, and Confirm stays off until a pick', () => {
  const picks = withPreselect({}, { 1: 'A' }, false);
  assert.deepEqual(picks, {});
  assert.equal(canConfirm(card, picks), false);
  assert.equal(canConfirm(card, { 2: 'B' }), true);
});

test("with preselect on the reply's pick fills each decision you haven't touched, not one you took back", () => {
  assert.deepEqual(withPreselect({ 2: '' }, { 1: 'A', 2: 'B' }, true), { 1: 'A', 2: '' });
  assert.deepEqual(withPreselect({ 1: 'B' }, { 1: 'A' }, true), { 1: 'B' });
  assert.equal(canConfirm(card, withPreselect({}, { 1: 'A' }, true)), true);
});

test('Confirm counts Decline and a written answer, but not a taken-back pick or a superseded decision', () => {
  assert.equal(canConfirm(card, { 1: '', 2: ' ' }), false);
  assert.equal(canConfirm(card, { 1: 'decline' }), true);
  assert.equal(canConfirm(card, { 2: 'after lunch' }), true);
  const old = { ...card, asks: card.asks.map((a) => (a.n === 1 ? { ...a, superseded: true } : a)) };
  assert.equal(canConfirm(old, { 1: 'A' }), false);
});
