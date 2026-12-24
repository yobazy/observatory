import test from 'node:test';
import assert from 'node:assert/strict';
import { heldError, heldLine, heldWhy, limitHolds, looksLikeMenu, triesNow } from '../src/nebula/limitGate.ts';
import { autoFor, resetOf } from '../src/nebula/limitCard.ts';

const NOW = new Date(2026, 11, 24, 12, 0).getTime();
const LATER = new Date(2026, 11, 27, 1, 35).getTime();
const limit = (over = {}) => ({ at: NOW - 60_000, text: 'limit', full: true, until: LATER, menu: true, odd: null, ...over });

test('a message goes in when no menu is up or it was closed, and is held with why otherwise', () => {
  assert.equal(heldWhy({ state: 'none' }, NOW), null);
  assert.equal(heldWhy({ state: 'open' }, NOW), null);
  assert.equal(heldWhy({ state: 'full', until: LATER }, NOW), "its plan's usage limit is used up until Dec 27, 1:35 AM");
  assert.equal(heldWhy({ state: 'full', until: null }, NOW), "its plan's usage limit is used up");
  assert.equal(heldWhy({ state: 'odd', why: 'another choice is marked' }, NOW), 'it needs the user: another choice is marked');
});

test('what the machine last said of a thread holds a message too, until it says there is room', () => {
  assert.match(limitHolds(limit(), NOW), /until Dec 27/);
  assert.match(limitHolds(limit({ full: null, until: null }), NOW), /used up$/);
  assert.match(limitHolds(limit({ full: false, odd: 'x' }), NOW), /needs the user/);
  assert.equal(limitHolds(limit({ full: false }), NOW), null);
  assert.equal(limitHolds(undefined, NOW), null);
});

test('a held message is tried again each minute, and soon once there is room', () => {
  assert.equal(triesNow(limit(), NOW - 30_000, NOW), false);
  assert.equal(triesNow(limit(), NOW - 60_000, NOW), true);
  assert.equal(triesNow(limit({ full: false }), NOW - 10_000, NOW), true);
  assert.equal(triesNow(limit({ full: false, odd: 'x' }), NOW - 10_000, NOW), false, 'its menu needs you');
  assert.equal(triesNow(limit(), undefined, NOW), true);
});

test('any sign of the menu is enough where the machine cannot be asked, wrapped or not', () => {
  assert.ok(looksLikeMenu(['  ❯ 1. Stop and wait for limit to reset']));
  assert.ok(looksLikeMenu(['❯ 1. Stop and wait for', '     limit to reset']));
  assert.ok(!looksLikeMenu(['❯ 1. Yes', '  2. No']));
});

test('its row says how long it is held', () => {
  const when = () => 'Sun 1:35 AM';
  assert.equal(heldLine(limit(), when, NOW), 'Held until the usage limit resets Sun 1:35 AM, or sooner if it does');
  assert.match(heldLine(limit({ full: false }), when, NOW), /goes in a moment/);
  assert.match(heldLine(limit({ odd: 'x' }), when, NOW), /needs you/);
  // With room, but a line already in its box, it doesn't promise a moment.
  assert.equal(heldLine(limit({ full: false }), when, NOW, "it needs the user: there's something in its input box"), "Held: there's something in its input box. See its terminal");
});

test("once the machine has seen the plan full, its reset is the plan's, sooner than the line said", () => {
  const stop = { text: 'limit', at: NOW, resetAt: LATER };
  const auto = { stopAt: NOW, text: 'limit', resetAt: NOW + 3_600_000, at: NOW + 3_660_000, state: 'scheduled' };
  assert.equal(resetOf(stop, autoFor(stop, auto)), LATER);
  assert.equal(resetOf(stop, autoFor(stop, { ...auto, fullAt: NOW + 60_000 })), NOW + 3_600_000);
});

test("a menu that may not be the limit's isn't called one", () => {
  assert.equal(heldError('Fix', "it needs the user: it's at a menu Observatory doesn't know"), "Fix can't take a message: it needs the user: it's at a menu Observatory doesn't know");
  assert.match(heldError('Fix', "its plan's usage limit is used up"), /is stopped at a usage limit/);
});
