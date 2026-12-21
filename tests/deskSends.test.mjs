import test from 'node:test';
import assert from 'node:assert/strict';

const { lastExchange, talkFrom, unlogged } = await import('../src/nebula/deskSends.ts');

const talk = (...kinds) => kinds.map((kind, i) => ({ kind, key: `${kind}${i}` }));

test('what you sent stops showing as sending the moment the log has it, held lines and all', () => {
  const sent = [{ text: 'anything waiting for me?', after: 5 }];
  assert.deepEqual(unlogged(sent, [{ kind: 'you', n: 4, text: 'anything waiting for me?' }]), sent, 'an older message with the same words is not it');
  assert.deepEqual(unlogged(sent, [{ kind: 'you', n: 6, text: 'anything waiting for me?\n\n[observatory] PR merged #1' }]), []);
  assert.deepEqual(unlogged(sent, undefined), sent);
});

test('the exchange you came back to stays on the desk while you say more', () => {
  const opened = talk('me', 'pet', 'me', 'pet');
  const anchor = opened[lastExchange(opened)].key;
  assert.equal(talkFrom(opened, anchor), 2);
  const later = [...opened, { kind: 'me', key: 'me4' }, { kind: 'pet', key: 'pet5' }];
  assert.equal(talkFrom(later, anchor), 2, 'your new message adds below; the last answer stays');
  assert.equal(talkFrom(later, 'gone'), 4, 'an anchor the log no longer has falls back to the last exchange');
  assert.equal(talkFrom(later, null), 0, 'with nothing said when it opened, everything since shows');
});
