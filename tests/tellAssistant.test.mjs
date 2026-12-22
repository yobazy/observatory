import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { keepTelling, lostTouch, nothingTold } from '../src/nebula/tellAssistant.ts';

const MIN = 60_000;
const START = 1_000 * MIN;
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe("telling the assistant's home what the other machines have", () => {
  let sent;
  let refuse;
  const send = (what) => (at) => {
    sent.push([what, (at - START) / MIN]);
    return refuse ? Promise.reject(new Error('unreachable')) : Promise.resolve(true);
  };
  const pass = async (minutes) => {
    await settle();
    for (let i = 0; i < minutes * 2; i++) {
      mock.timers.tick(MIN / 2);
      await settle();
    }
  };
  beforeEach(() => {
    sent = [];
    refuse = false;
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START });
  });
  afterEach(() => mock.timers.reset());

  it('a change goes within a minute of the last, and the same again every ten', async () => {
    const told = nothingTold();
    let stop = keepTelling(told, 'a', send('a'));
    await pass(0.5);
    stop();
    stop = keepTelling(told, 'b', send('b'));
    await pass(24);
    stop();
    await pass(30);
    assert.deepEqual(sent, [['a', 0], ['b', 1], ['b', 11], ['b', 21]]);
  });

  it('the same goes again after a reconnect, not only when it changes', async () => {
    const told = nothingTold();
    const stop = keepTelling(told, 'a', send('a'));
    await pass(3);
    stop();
    lostTouch(told);
    const again = keepTelling(told, 'a', send('a'));
    await pass(1);
    again();
    assert.deepEqual(sent, [['a', 0], ['a', 3]]);
  });

  it('one that fails is tried again in a minute', async () => {
    refuse = true;
    const stop = keepTelling(nothingTold(), 'a', send('a'));
    await pass(1.5);
    refuse = false;
    await pass(5);
    stop();
    assert.deepEqual(sent, [['a', 0], ['a', 1], ['a', 2]]);
  });
});
