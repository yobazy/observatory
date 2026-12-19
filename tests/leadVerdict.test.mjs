import test from 'node:test';
import assert from 'node:assert/strict';
import { isVerdict } from '../src/nebula/leadChat.ts';
import { answerRules } from '../src/nebula/leadAsk.ts';

test("a lead's answer to a permission check isn't a reply to you; anything more is", () => {
  assert.equal(isVerdict('VERDICT 0a1b2c ALLOW: committed on main'), true);
  assert.equal(isVerdict('**VERDICT 0a1b2c ASK: not sure**\n'), true);
  assert.equal(isVerdict('VERDICT 0a1b2c ALLOW: fine\n\nASK_USER: may I merge #12?'), false);
  assert.equal(isVerdict('The verdict is in.'), false);
});

test('a project lead is told how to answer a permission check, and the top lead is not', () => {
  const o = { name: 'Lead shop', notes: '~/n.md' };
  assert.match(answerRules(o).join('\n'), /Permission check <code> from Observatory/);
  assert.doesNotMatch(answerRules({ ...o, passOn: true }).join('\n'), /Permission check/);
});
