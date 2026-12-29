// Whether some code reads a long input as fast as a short one, a character at
// a time: the guard against a regex that backtracks or a loop inside a loop.
import assert from 'node:assert/strict';

/** The CPU this process used for `run`, in ms. Unlike the clock, it doesn't
 *  count the time a busy machine gave to something else. */
function cpu(run) {
  const from = process.cpuUsage();
  run();
  const { user, system } = process.cpuUsage(from);
  return (user + system) / 1000;
}

const TIMES = 16;
/** What's too quick to compare: a short run counts as at least this many ms. */
const LEAST = 0.05;

/** Fails when `run` takes much more than 16 times longer on an input 16 times
 *  as long. `make(n)` gives the input for a size, and `n` is the long one's.
 *  Both run on this machine, now, so how fast it is doesn't matter. `power` is
 *  2 for code known to go over its input once for each part of it. */
export function readsEvenly(run, make, n, what = '', power = 1) {
  // Halfway, by ratio, to the next power: 64, between the 16 times that code
  // reading each character once takes and the 256 of a loop inside a loop.
  const most = TIMES ** (power + 0.5);
  const short = make(Math.round(n / TIMES));
  const long = make(n);
  // The best of many, as the code is slow while it's cold. A short run that
  // seems slow would hide a slow `run`, so these are all done first.
  let base = Infinity;
  for (let i = 0; i < 30; i++) base = Math.min(base, cpu(() => run(short)));
  base = Math.max(base, LEAST);
  // A long one that seems slow is noise if another isn't. One that takes whole
  // seconds isn't noise.
  let took = Infinity;
  for (let i = 0, spent = 0; i < 10 && spent < 3000 && took > base * most; i++) {
    const ms = cpu(() => run(long));
    took = Math.min(took, ms);
    spent += ms;
  }
  assert.ok(took <= base * most, `${what && `${what}: `}${TIMES} times the input took ${Math.round(took / base)} times as long, over ${most} (${base.toFixed(2)} ms, then ${took.toFixed(1)})`);
}
