// Random bursts of a busy project's lines through what a lead's lines go
// through (leadDigest.ts, leadWake.ts): held, digested as they join a queued
// message, digested again. Whatever the order, nothing a lead must act on is
// lost, said twice or changed, every thread's latest state is there, and no
// line is put on another thread. Seeds are fixed, so a failure repeats.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readsEvenly } from './support/speed.mjs';

const { digest, digestText, overtaken, ownWords, unfold } = await import('../src/nebula/leadDigest.ts');
const { eventLine } = await import('../src/nebula/lead.ts');
const { parseActions } = await import('../src/nebula/leadLines.ts');
const { hold, splitHeld, withHeld, DROPPED, MAX_HELD } = await import('../src/nebula/leadWake.ts');

const P = '[observatory] ';

/** mulberry32: the same lines for the same seed. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Four threads on three branches (a builder and its reviewer share one), a
// thread on the main checkout, and a branch name used by two threads in turn.
const THREADS = [
  { id: 'a1', title: 'Cart Badge', branch: 'cart-badge', pr: 7 },
  { id: 'r1', title: 'Review Cart Badge', branch: 'cart-badge', pr: 7 },
  { id: 'a2', title: 'Price Tags', branch: 'price-tags', pr: 8 },
  { id: 'a3', title: 'Search: the page (v2)', branch: 'search', pr: 9 },
  { id: 'm-1', title: 'Tidy Notes', branch: 'main', pr: null },
  { id: 'a5', title: 'Cart Badge Again', branch: 'cart-badge', pr: 11 },
];
const WORDS = ['Wrote the badge and its test', 'Needs a look at the redirect', 'Merged, nothing left', 'and finished: the lot', 'and safe to close', 'see Price Tags on price-tags (agent a2)', 'merged', 'every check passed', ''];

/** One line of any kind the app writes to a lead, about a random thread. */
function line(r, n) {
  const t = THREADS[Math.floor(r() * THREADS.length)];
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const about = `${t.title} on ${t.branch} (agent ${t.id})`;
  const url = t.pr ? ` https://github.com/acme/shop/pull/${t.pr}` : '';
  // As leadEventLine.ts writes a line's own words.
  const need = ownWords(pick(WORDS));
  const tail = need ? `: ${need}` : '';
  const kinds = [
    () => `${P}finished: ${about}${tail}`,
    () => `${P}finished: ${about}${tail}`,
    () => `${P}needs you: ${about}${tail}`,
    () => `${P}safe to close: ${about}${tail}`,
    () => (t.pr ? `${P}PR opened #${t.pr}: ${about}${url}${tail}` : `${P}finished: ${about}`),
    () => (t.pr ? `${P}CI passed #${t.pr}: ${about}${url}: every check passed` : `${P}finished: ${about}`),
    () => (t.pr ? `${P}PR merged #${t.pr}: ${about}${url}${tail}` : `${P}finished: ${about}`),
    // What a lead must act on, or was told in so many words: each is its own line (n).
    () => `${P}CI failed #${t.pr ?? 99}: ${about}${url}: lint, e2e (${n})`,
    () => `${P}failed: ${about}: stuck on the same error (${n})`,
    () => `${P}stalled: ${about}: cut off with changes not committed (${n})`,
    () => `${P}ASK from ${t.title} (agent ${t.id}): Which way, ${n}? Answer with REPLY ${t.id}: <answer>`,
    () => `${P}DONE ${pick(['done', 'blocked', 'failed'])}: ${about}: did it (${n}) | evidence: #${t.pr ?? 0}`,
    () => `${P}exited: ${about}: its CLI exited (${n}); check its branch, then restart or reassign it`,
    () => `${P}the user answered "tax ${n}": yes (your question: Include tax?)`,
    () => `${P}refused NUDGE ${t.id}: it's still working (${n})`,
    () => `${P}refused MERGE #${t.pr ?? 99}: #${t.pr ?? 99}'s checks haven't all passed (${n})`,
    () => `${P}from the top lead: look at the cart (${n})`,
    // What the app did with the lead's own lines.
    () => `${P}archived ${t.id}`,
    () => `${P}the user archived ${t.id} (your ASK)`,
    () => `${P}nudged ${t.id}`,
    () => `${P}started ${t.branch} (agent ${t.id})`,
    () => `${P}removed the worktree on ${t.branch}`,
    () => (t.pr ? `${P}merged #${t.pr}` : `${P}nudged ${t.id}`),
    () => `${P}refused ARCHIVE ${t.id}: that thread is archived`,
    () => `${P}refused REMOVE ${t.branch}: no worktree on ${t.branch} in this project`,
    () => `${P}sent your answer to ${t.id}`,
  ];
  return pick(kinds)();
}

const burst = (r, most = 40) => Array.from({ length: 1 + Math.floor(r() * most) }, (_, i) => line(r, `${Math.floor(r() * 1e6)}.${i}`));

/** Lines a lead can't do without: what broke, what was asked, what was answered. */
const MUST = /^\[observatory\] (?:CI failed|failed|stalled|ASK from|DONE|exited|the user answered|refused NUDGE|refused MERGE|from the top lead)/;
const STATE = /^\[observatory\] (finished|needs you|safe to close): .*? on (\S+) \(agent ([\w-]+)\)/;
const PR = /^\[observatory\] (PR opened|CI passed|PR merged) #(\d+): .*? on (\S+) \(agent ([\w-]+)\)/;
const RANK = { 'PR opened': 0, 'CI passed': 1, 'PR merged': 2 };

/** What a burst must still say once it has been through `out` (the lines a
 *  lead reads, as the ones they were made from). */
function check(input, out, where) {
  const read = out.flatMap(unfold);
  for (const l of out) assert.ok(l.length <= 300 || input.includes(l), `${where}: a line it made is over 300 characters: ${l}`);
  // Nothing it must act on is lost, doubled, reworded or moved past another.
  const must = input.filter((l) => MUST.test(l));
  assert.deepEqual(read.filter((l) => MUST.test(l)), must, `${where}: the lines a lead must act on`);
  // Nothing is said that the burst didn't say, of that thread, branch and PR.
  const said = new Set(input.flatMap((l) => [STATE.exec(l), PR.exec(l)].filter(Boolean).map((m) => m.slice(1).join('|'))));
  for (const l of read) for (const m of [STATE.exec(l), PR.exec(l)]) if (m) assert.ok(said.has(m.slice(1).join('|')), `${where}: a line about a thread that never said it: ${l}`);
  const items = (re) => (ls) => new Set(ls.flatMap((l) => (re.exec(l)?.[1] ?? '').split(', ').filter(Boolean)));
  for (const re of [/^\[observatory\] archived (.+)$/, /^\[observatory\] nudged (.+)$/, /^\[observatory\] removed the worktrees? on (.+)$/, /^\[observatory\] refused ARCHIVE (.+?): /, /^\[observatory\] refused REMOVE (.+?): /])
    assert.deepEqual([...items(re)(read)].sort(), [...items(re)(input)].sort(), `${where}: ${re}`);
  // Each thread's latest state is there, unless the thread or its branch went, or its own report came, after.
  const last = new Map();
  input.forEach((l, i) => {
    const m = STATE.exec(l);
    if (m) last.set(m[3], { i, kind: m[1], branch: m[2] });
  });
  for (const [agent, s] of last) {
    const after = input.slice(s.i + 1);
    const gone = after.some((l) => l === `${P}archived ${agent}` || l.startsWith(`${P}the user archived ${agent} `) || l === `${P}removed the worktree on ${s.branch}` || (s.kind === 'finished' && new RegExp(`^\\[observatory\\] DONE \\w+: .*? \\(agent ${agent}\\)`).test(l)));
    const have = read.filter((l) => STATE.exec(l)?.[3] === agent);
    if (gone) assert.ok(have.length <= 1, `${where}: ${agent} has two states`);
    else assert.deepEqual(have.map((l) => STATE.exec(l)[1]), [s.kind], `${where}: the latest state of ${agent}`);
  }
  // Each PR is as far along as the burst took it, and said once.
  const far = new Map();
  for (const l of input) {
    const m = PR.exec(l);
    if (m) far.set(m[2], Math.max(far.get(m[2]) ?? -1, RANK[m[1]]));
  }
  for (const [pr, rank] of far) {
    const have = read.map((l) => PR.exec(l)).filter((m) => m?.[2] === pr);
    // Checks that passed before they failed aren't said to have passed.
    const failedAfter = rank === 1 && input.findLastIndex((l) => l.startsWith(`${P}CI failed #${pr}:`)) > input.findLastIndex((l) => l.startsWith(`${P}CI passed #${pr}:`));
    if (failedAfter) assert.ok(have.length <= 1, `${where}: #${pr} said twice`);
    else assert.deepEqual(have.map((m) => RANK[m[1]]), [rank], `${where}: how far #${pr} got`);
  }
}

test('a random burst, digested, still says everything a lead must act on, each once and as written', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const input = burst(rng(seed));
    check(input, digest(input), `seed ${seed}`);
  }
});

test('lines that join a queued message a few at a time come to what one digest of them all would say', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    const input = burst(r);
    // As leadTell.ts does: each batch is digested as it's queued, and again with every batch that joins it.
    let queued = '';
    const cuts = [];
    for (let at = 0; at < input.length; ) {
      const n = 1 + Math.floor(r() * 6);
      cuts.push(n);
      const text = input.slice(at, at + n).join('\n');
      queued = digestText(queued ? `${queued}\n${text}` : text);
      at += n;
    }
    check(input, queued.split('\n'), `seed ${seed}, joined ${cuts.join('+')}`);
    // What the chat and the desk's log read from it is the same.
    check(input, splitHeld(queued).lines, `seed ${seed}, as the chat reads it`);
    // And digesting what was digested says nothing more or less.
    assert.deepEqual(digest(digest(input)).flatMap(unfold), digest(input).flatMap(unfold), `seed ${seed}: digested twice`);
    assert.deepEqual(digest(digest(digest(input))), digest(digest(input)), `seed ${seed}: digested three times`);
  }
});

test('held a few at a time, then sent under a message of yours or with a failure, a burst still says it all', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    // Only what's held: the routine lines and what the app did.
    const input = burst(r, 30).filter((l) => !MUST.test(l));
    let held = [];
    for (let at = 0; at < input.length; ) {
      const n = 1 + Math.floor(r() * 5);
      held = hold(held, input.slice(at, at + n));
      at += n;
    }
    assert.ok(!held.includes(DROPPED), `seed ${seed}: nothing was dropped for room`);
    // hold() keeps the newest of a line said twice, so the burst is read that way too.
    const once = input.filter((l, i) => input.lastIndexOf(l) === i);
    const { words, lines } = splitHeld(withHeld('Where are we?', held));
    assert.equal(words, 'Where are we?');
    check(once, lines, `seed ${seed}, under your message`);
    const failure = `${P}CI failed #7: Cart Badge on cart-badge (agent a1): lint (now)`;
    check([...once, failure], digest([...held, failure]), `seed ${seed}, with a failure`);
  }
});

test('more held than is kept: the newest stay, the lead is told once that some went, and the count never passes the cap', () => {
  const r = rng(7);
  let held = [];
  for (let i = 0; i < 300; i++) {
    held = hold(held, [`${P}nudged t${i}`, ...(r() < 0.3 ? [`${P}finished: T on b${i} (agent t${i})`] : [])]);
    assert.ok(held.length <= MAX_HELD, `after ${i}: ${held.length} held`);
    assert.equal(held.filter((l) => l === DROPPED).length, i >= MAX_HELD ? 1 : held.includes(DROPPED) ? 1 : 0);
    assert.equal(held.at(-1).includes(`t${i}`), true, 'the newest is kept');
  }
  assert.equal(held[0], DROPPED);
});

test('a long line of anything is read in linear time by the digest and the reader', () => {
  const long = [
    (n) => `${P}archived ${'a1, '.repeat(n)}`,
    (n) => `${P}refused ARCHIVE ${'a1, '.repeat(n)}x`,
    (n) => `${P}removed the worktrees on ${'b, '.repeat(n)}`,
    (n) => `${P}finished: ${' on b (agent '.repeat(n)}`,
    (n) => `${P}PR merged #1: ${'x on '.repeat(n)}: and finished`,
    (n) => `${P}merged ${'#1, '.repeat(n)}`,
    (n) => `${P}DONE done: ${'(agent '.repeat(n)}`,
  ];
  const read = (l) => {
    unfold(l);
    digest([l, l]);
    overtaken([l, `${P}archived a1`, l]);
    hold([l], [l]);
    splitHeld(l);
  };
  for (const make of long) readsEvenly(read, make, 40_000, `${make}`);
});

test("a PR's line whose own words open like a turn said with it isn't read as that turn", () => {
  // As leadEventLine.ts makes it: a summary that happens to start "and safe to close".
  const opened = eventLine({ kind: 'PR opened', title: 'Price Tags', branch: 'price-tags', agentId: 'a2', need: ownWords('and safe to close: nothing left'), pr: { number: 8, url: 'https://github.com/acme/shop/pull/8' } });
  assert.equal(opened, `${P}PR opened #8: Price Tags on price-tags (agent a2) https://github.com/acme/shop/pull/8: And safe to close: nothing left`);
  assert.deepEqual(unfold(opened), [opened]);
  // The thread is waiting on you, and stays so: nothing says it's safe to close.
  const waits = `${P}needs you: Price Tags on price-tags (agent a2): Which currency?`;
  assert.deepEqual(digest(digest([waits, opened])).flatMap(unfold), [waits, opened]);
  // The app's refusal of a list it couldn't read is one line, not a refusal for each.
  const unread = `${P}refused ARCHIVE a1, a2: write it as ARCHIVE <agent id>: <why>, or with several between commas and nothing else`;
  assert.deepEqual(unfold(unread), [unread]);
  const reasoned = `${P}refused ARCHIVE a1, a2: merged, a3: gone: write it as ARCHIVE <agent id>: <why>, or with several between commas and nothing else`;
  assert.deepEqual(unfold(reasoned), [reasoned]);
  assert.deepEqual(digest([unread, reasoned, unread]), [unread, reasoned, unread]);
  // As leadLines.ts refuses one for a colon in its reason: the very words it says.
  const [colon] = parseActions('ARCHIVE a1, a2: merged, a3: gone');
  const refused = `${P}refused ${colon.line}: ${colon.why}`;
  assert.equal(refused, `${P}refused ARCHIVE a1, a2: merged, a3: gone: give a list one reason with no colon in it, or write a line for each`);
  assert.deepEqual(unfold(refused), [refused]);
  assert.deepEqual(splitHeld(refused).lines, [refused]);
  assert.equal(ownWords('and then some'), 'and then some');
  assert.equal(ownWords('and finished'), 'And finished');
});

test("a turn from before a failure isn't said after it", () => {
  const A = 'Fix on fix (agent a1)';
  const lines = [`${P}finished: ${A}: did the thing`, `${P}failed: ${A}: crashed on the same error`, `${P}PR opened #7: ${A} https://github.com/acme/shop/pull/7: did the thing`, `${P}CI failed #7: ${A} https://github.com/acme/shop/pull/7: lint`];
  // Joined, "finished" would read as coming after the crash.
  assert.deepEqual(digest(lines), lines);
  assert.deepEqual(digest(digest(lines)), lines);
  // With nothing broken in between, they still join.
  assert.deepEqual(digest([lines[0], lines[2]]), [`${P}PR opened #7: ${A} https://github.com/acme/shop/pull/7: and finished: did the thing`]);
  // Said again and again, it's said once, however often it's digested.
  const same = `${P}refused ARCHIVE a1: that thread is archived`;
  let queued = '';
  for (let i = 0; i < 6; i++) queued = digestText(queued ? `${queued}\n${same}` : same);
  assert.equal(queued, same);
});
