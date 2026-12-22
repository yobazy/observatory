// What a busy project's lines come to before its lead reads them
// (leadDigest.ts), which refusals wake it (leadQuiet.ts), and that the chat
// and the desk's log still read every line.
import test from 'node:test';
import assert from 'node:assert/strict';

const { digest, digestText, overtaken, unfold } = await import('../src/nebula/leadDigest.ts');
const { namedIn, needsNothing } = await import('../src/nebula/leadQuiet.ts');
const { hold, reportWakes, splitHeld, withHeld } = await import('../src/nebula/leadWake.ts');
const { decide } = await import('../src/nebula/leadActions.ts');
const { archiveHold, archiveHoldLine } = await import('../src/nebula/leadReport.ts');
const { askRefusal } = await import('../src/nebula/leadMerge.ts');
const { chatItems } = await import('../src/nebula/projectChat.ts');
const { leadLog } = await import('../src/nebula/leadLog.ts');
const { EMPTY_DESK } = await import('../src/nebula/leadDesk.ts');

const P = '[observatory] ';
const URL = 'https://github.com/acme/shop/pull/7';

test('a thread that finished, opened a PR, went green, merged and said safe to close is one line', () => {
  const lines = [
    `${P}finished: Cart Badge on cart-badge (agent a1): Wrote the badge and its test`,
    `${P}PR opened #7: Cart Badge on cart-badge (agent a1) ${URL}: Wrote the badge and its test`,
    `${P}CI passed #7: Cart Badge on cart-badge (agent a1) ${URL}: every check passed`,
    `${P}PR merged #7: Cart Badge on cart-badge (agent a1) ${URL}: merged`,
    `${P}safe to close: Cart Badge on cart-badge (agent a1): Merged, nothing left`,
  ];
  assert.deepEqual(digest(lines), [`${P}PR merged #7: Cart Badge on cart-badge (agent a1) ${URL}: and safe to close: Merged, nothing left`]);
});

test("a thread's reviewer keeps a line of its own, so each can be archived by its id", () => {
  const lines = [
    `${P}finished: Review Cart Badge on cart-badge (agent r1): VERDICT: PASS`,
    `${P}CI passed #7: Cart Badge on cart-badge (agent a1) ${URL}: every check passed`,
    `${P}safe to close: Review Cart Badge on cart-badge (agent r1): Passed`,
  ];
  assert.deepEqual(digest(lines), [`${P}CI passed #7: Cart Badge on cart-badge (agent a1) ${URL}: every check passed`, `${P}safe to close: Review Cart Badge on cart-badge (agent r1): Passed`]);
});

test('of a thread\'s turns only the latest is kept: a turn after "safe to close" takes it back', () => {
  const fin = (need) => `${P}finished: Fix on fix (agent a1): ${need}`;
  const safe = `${P}safe to close: Fix on fix (agent a1): done`;
  assert.deepEqual(overtaken([fin('one'), safe]), [safe]);
  assert.deepEqual(overtaken([safe, fin('went on')]), [fin('went on')]);
  assert.deepEqual(overtaken([`${P}needs you: Fix on fix (agent a1): Which colour?`, fin('picked one')]), [fin('picked one')]);
  // Another thread's are its own.
  assert.deepEqual(overtaken([fin('one'), `${P}finished: Other on main (agent a2): two`]), [fin('one'), `${P}finished: Other on main (agent a2): two`]);
});

test("a failure, a question, an answer and anything unread pass as they are, where they were", () => {
  const lines = [
    `${P}failed: Fix on fix (agent a1): stuck on the same error`,
    `${P}finished: Fix on fix (agent a1): one`,
    `${P}CI failed #7: Fix on fix (agent a1) ${URL}: lint`,
    `${P}the user answered "Cart retries": Stop and tell them (your question: Stop after three tries?)`,
    `${P}stalled: Other on other (agent a2): cut off mid-work, nothing committed`,
    `${P}started fix-2 (agent a3)`,
    `${P}refused START fix-3: 2 of your tasks are running, at most 2`,
    `${P}something new the app says one day`,
    `${P}finished: Fix on fix (agent a1): two`,
  ];
  assert.deepEqual(digest(lines), [...lines.slice(0, 1), ...lines.slice(2)]);
});

test('checks that passed before they failed are not said to have passed, and ones that failed before they passed are both said', () => {
  const passed = `${P}CI passed #7: Fix on fix (agent a1) ${URL}: every check passed`;
  const failed = `${P}CI failed #7: Fix on fix (agent a1) ${URL}: lint`;
  assert.deepEqual(overtaken([passed, failed]), [failed]);
  assert.deepEqual(overtaken([failed, passed]), [failed, passed]);
  // Another PR's checks are its own.
  assert.deepEqual(overtaken([passed, `${P}CI failed #8: Other on other (agent a2): lint`]), [passed, `${P}CI failed #8: Other on other (agent a2): lint`]);
});

test("a task's own DONE report says its turn ended; a thread the lead archived, or whose worktree it removed, has no turns left to tell", () => {
  const fin = `${P}finished: Fix on fix (agent a1): one`;
  const done = `${P}DONE done: Fix on fix (agent a1): Fixed it | evidence: tests pass`;
  assert.deepEqual(overtaken([fin, done]), [done]);
  assert.deepEqual(overtaken([fin, `${P}archived a1`]), [`${P}archived a1`]);
  assert.deepEqual(overtaken([fin, `${P}the user archived a1 (your ASK)`]), [`${P}the user archived a1 (your ASK)`]);
  assert.deepEqual(overtaken([fin, `${P}removed the worktree on fix`]), [`${P}removed the worktree on fix`]);
  // Not another's, and not what it did after.
  assert.deepEqual(overtaken([fin, `${P}archived a2`, `${P}removed the worktree on other`]), [fin, `${P}archived a2`, `${P}removed the worktree on other`]);
  assert.deepEqual(overtaken([`${P}archived a1`, fin]), [`${P}archived a1`, fin]);
  // Its PR merging is still news once the thread is archived: the worktree is there to remove.
  const merged = `${P}PR merged #7: Fix on fix (agent a1) ${URL}: merged`;
  assert.deepEqual(overtaken([merged, `${P}archived a1`]), [merged, `${P}archived a1`]);
  assert.deepEqual(overtaken([`${P}merged #7`, merged]), [merged]);
  assert.deepEqual(overtaken([`${P}merged #8`, merged]), [`${P}merged #8`, merged]);
  // A report that names another thread is still its own thread's.
  const other = `${P}finished: Other on b (agent b2): one`;
  assert.deepEqual(overtaken([other, `${P}DONE done: Fix on fix (agent a1): as Other on b (agent b2) asked`]), [other, `${P}DONE done: Fix on fix (agent a1): as Other on b (agent b2) asked`]);
});

test('what the app did with several action lines is said once per kind, where the first of them stood', () => {
  const lines = [
    `${P}archived a1`,
    `${P}removed the worktree on fix`,
    `${P}refused ARCHIVE a4: that thread is archived`,
    `${P}archived a2`,
    `${P}nudged a9`,
    `${P}refused ARCHIVE a5: that thread is archived`,
    `${P}refused ARCHIVE a6: it hasn't said ✅ Safe to close`,
    `${P}removed the worktree on cart-badge`,
    `${P}archived a3`,
    `${P}merged #7`,
    `${P}merged #9`,
    `${P}merged #8, which was labelled hold`,
  ];
  assert.deepEqual(digest(lines), [
    `${P}archived a1, a2, a3`,
    `${P}removed the worktrees on fix, cart-badge`,
    `${P}refused ARCHIVE a4, a5: that thread is archived`,
    `${P}nudged a9`,
    `${P}refused ARCHIVE a6: it hasn't said ✅ Safe to close`,
    `${P}merged #7, #9`,
    `${P}merged #8, which was labelled hold`,
  ]);
});

test('more of one kind than fit a line go on as many lines as it takes, none lost', () => {
  const ids = Array.from({ length: 30 }, (_, i) => `01JABCDEFGHJKMNPQRSTVWXY${String(i).padStart(2, '0')}`);
  const out = digest(ids.map((id) => `${P}archived ${id}`));
  assert.equal(out.length, 4);
  assert.ok(out.every((l) => l.length <= 300));
  assert.deepEqual(out.flatMap(unfold), ids.map((id) => `${P}archived ${id}`));
});

test('a digested line reads back as the lines it was made from, and one it never made as itself', () => {
  assert.deepEqual(unfold(`${P}archived a1, a2`), [`${P}archived a1`, `${P}archived a2`]);
  assert.deepEqual(unfold(`${P}removed the worktrees on fix, cart-badge`), [`${P}removed the worktree on fix`, `${P}removed the worktree on cart-badge`]);
  assert.deepEqual(unfold(`${P}refused REMOVE fix, other: no worktree on it in this project`), [`${P}refused REMOVE fix: no worktree on it in this project`, `${P}refused REMOVE other: no worktree on it in this project`]);
  assert.deepEqual(unfold(`${P}PR merged #7: Cart Badge on cart-badge (agent a1) ${URL}: and safe to close: Merged, nothing left`), [
    `${P}PR merged #7: Cart Badge on cart-badge (agent a1) ${URL}`,
    `${P}safe to close: Cart Badge on cart-badge (agent a1): Merged, nothing left`,
  ]);
  assert.deepEqual(unfold(`${P}CI passed #7: Cart Badge on cart-badge (agent a1) ${URL}: and needs you: Merge it?`), [`${P}CI passed #7: Cart Badge on cart-badge (agent a1) ${URL}`, `${P}needs you: Cart Badge on cart-badge (agent a1): Merge it?`]);
  for (const line of ['Not a line of the app', `${P}archived a1`, `${P}finished: A, b and c on main (agent a1): archived a1, a2`, `${P}refused NUDGE a1, a2: no thread has that id`, `${P}PR merged #7: T on b (agent a1): and then some`])
    assert.deepEqual(unfold(line), [line]);
});

test('digesting what was digested changes nothing, and lines that join a waiting message fold into it', () => {
  const first = [`${P}finished: Fix on fix (agent a1): one`, `${P}PR opened #7: Fix on fix (agent a1) ${URL}: one`, `${P}archived a8`, `${P}archived a9`];
  const once = digest(first);
  // The PR's line has the turn's words, so the turn ending needs no line of its own.
  assert.deepEqual(once, [`${P}PR opened #7: Fix on fix (agent a1) ${URL}: one`, `${P}archived a8, a9`]);
  assert.deepEqual(digest(once), once);
  // The queue's message, with what came while the lead was still busy.
  assert.equal(
    digestText([...once, `${P}PR merged #7: Fix on fix (agent a1) ${URL}: merged`, `${P}safe to close: Fix on fix (agent a1): done`, `${P}archived a7`].join('\n')),
    [`${P}archived a8, a9, a7`, `${P}PR merged #7: Fix on fix (agent a1) ${URL}: and safe to close: done`].join('\n'),
  );
});

test("a thread that speaks after its branch was removed, or after it was archived, is still heard however often the message is digested", () => {
  // One line at a time, as they join a busy lead's queue: a new task took the branch's name.
  const lines = [`${P}CI failed #9: Other on other (agent c3): lint`, `${P}removed the worktree on fix`, `${P}needs you: Retry on fix (agent b2): Which database?`, `${P}removed the worktree on old`, `${P}archived b1`, `${P}finished: Late on main (agent b1): one more thing`, `${P}archived b9`, `${P}nudged c3`];
  let text = '';
  for (const line of lines) text = digestText(text ? `${text}\n${line}` : line);
  assert.equal(
    text,
    [`${P}CI failed #9: Other on other (agent c3): lint`, `${P}removed the worktrees on fix, old`, `${P}needs you: Retry on fix (agent b2): Which database?`, `${P}archived b1, b9`, `${P}finished: Late on main (agent b1): one more thing`, `${P}nudged c3`].join('\n'),
  );
  assert.equal(digestText(text), text);
  assert.equal(digestText(lines.join('\n')), text);
});

test("what was done after a failure or a question isn't said together with what was done before it", () => {
  const failed = `${P}CI failed #8: Other on other (agent a2): lint`;
  assert.deepEqual(digest([`${P}merged #7`, failed, `${P}merged #8`]), [`${P}merged #7`, failed, `${P}merged #8`]);
  const stuck = `${P}failed: Fix on fix (agent a1): stuck on the same error`;
  assert.deepEqual(digest([`${P}nudged a1`, `${P}archived a8`, stuck, `${P}nudged a1`, `${P}archived a9`, `${P}archived a7`]), [`${P}nudged a1`, `${P}archived a8`, stuck, `${P}nudged a1`, `${P}archived a9, a7`]);
  // A thread starting, or its turn ending, is no such line.
  assert.deepEqual(digest([`${P}archived a8`, `${P}started fix-2 (agent a3)`, `${P}finished: Late on main (agent a4): done`, `${P}archived a9`]), [`${P}archived a8, a9`, `${P}started fix-2 (agent a3)`, `${P}finished: Late on main (agent a4): done`]);
});

test("a PR's words aren't lost when its thread's lines join it one at a time", () => {
  const lines = [`${P}PR opened #7: Fix on fix (agent a1) ${URL}: Opened with the migrations untested`, `${P}finished: Fix on fix (agent a1): Opened with the migrations untested`, `${P}needs you: Fix on fix (agent a1): Which database?`];
  let text = '';
  for (const line of lines) text = digestText(text ? `${text}\n${line}` : line);
  assert.equal(text, [lines[0], lines[2]].join('\n'));
  assert.equal(digestText(lines.join('\n')), text);
  // Nor does an earlier turn's summary stay on the PR's line once a later turn has spoken.
  const merged = [`${P}PR merged #7: Fix on fix (agent a1) ${URL}: merged`, `${P}finished: Fix on fix (agent a1): Did X`, `${P}safe to close: Fix on fix (agent a1): All landed`];
  let queued = '';
  for (const line of merged) queued = digestText(queued ? `${queued}\n${line}` : line);
  assert.equal(queued, `${P}PR merged #7: Fix on fix (agent a1) ${URL}: and safe to close: All landed`);
  assert.equal(digestText(merged.join('\n')), queued);
});

test("a need that names another thread doesn't make the line that thread's", () => {
  const lines = [`${P}needs you: B task on b (agent b2): Pick A or B?`, `${P}finished: A task on a (agent a1): Handed the rest to Other on b (agent b2)`, `${P}DONE done: C task on c (agent c3): as Other on b (agent b2) asked`];
  assert.deepEqual(digest(lines), lines);
  assert.deepEqual(digest([lines[1], lines[0]]), [lines[1], lines[0]]);
});

test("rules that run over lines of their own, and your words, aren't touched", () => {
  const rules = `${P}your level is now 3, Act on safe things. You start and look after threads.\nARCHIVE <agent id>: <why>\n${P}from the top lead: <brief>\nObservatory refuses anything above your level.`;
  assert.equal(digestText(rules), rules);
  const held = [`${P}archived a1`, `${P}archived a2`];
  assert.equal(withHeld('archived a1? And is #7 in?\n', held), `archived a1? And is #7 in?\n\n${P}archived a1, a2`);
  assert.equal(withHeld('Hi', []), 'Hi');
});

test("a PR's line and its thread's stay two lines when one would be too long, or would lose what the PR's line said", () => {
  const long = [`${P}PR opened #7: Fix on fix (agent a1) ${URL}`, `${P}needs you: Fix on fix (agent a1): ${'Which database should I use? '.repeat(8)}`];
  assert.deepEqual(digest(long), long);
  // A title so long its line was cut to fit: the question still has a line.
  const title = [`${P}PR opened #12: ${'T'.repeat(220)} on fix (agent a1) ${URL}`, `${P}needs you: ${'T'.repeat(220)} on fix (agent a1): Which database should I use?`];
  assert.deepEqual(digest(title), title);
  const said = [`${P}PR opened #7: Fix on fix (agent a1) ${URL}: Opened with the migrations untested`, `${P}finished: Fix on fix (agent a1): Done`];
  assert.deepEqual(digest(said), said);
  // The turn's own words on the PR's line are said once; a question in the same words still has its line.
  assert.deepEqual(digest([`${P}PR opened #7: Fix on fix (agent a1) ${URL}: Done`, `${P}finished: Fix on fix (agent a1): Done`]), [`${P}PR opened #7: Fix on fix (agent a1) ${URL}: Done`]);
  const asks = [`${P}PR opened #7: Fix on fix (agent a1) ${URL}: Merge it?`, `${P}needs you: Fix on fix (agent a1): Merge it?`];
  assert.deepEqual(digest(asks), asks);
  assert.deepEqual(digest([`${P}PR opened #7: Fix on fix (agent a1) ${URL}`, `${P}finished: Fix on fix (agent a1): Done`]), [`${P}PR opened #7: Fix on fix (agent a1) ${URL}: and finished: Done`]);
  assert.deepEqual(digest([`${P}CI passed #7: Fix on fix (agent a1) ${URL}: every check passed`, `${P}needs you: Fix on fix (agent a1): Merge it?`]), [`${P}CI passed #7: Fix on fix (agent a1) ${URL}: and needs you: Merge it?`]);
});

test('held lines past what is kept go oldest first, and the lead is told some did, once', () => {
  const lines = Array.from({ length: 45 }, (_, i) => `${P}finished: T${i} on b${i} (agent a${i}): ${i}`);
  const DROPPED = `${P}more routine updates than Observatory keeps came before these, and the oldest were dropped: look at your threads and PRs as they are now`;
  const held = hold([], lines);
  assert.deepEqual([held.length, held[0], held[1], held[39]], [40, DROPPED, lines[6], lines[44]]);
  const more = hold(held, [`${P}finished: T45 on b45 (agent a45): 45`]);
  assert.deepEqual([more.length, more[0], more[1], more.filter((l) => l === DROPPED).length], [40, DROPPED, lines[7], 1]);
  assert.deepEqual(hold([], lines.slice(0, 40)), lines.slice(0, 40));
});

test('held lines keep only what still holds, so a thread that finished and then merged holds one place', () => {
  const held = hold([`${P}finished: Fix on fix (agent a1): one`, `${P}PR opened #7: Fix on fix (agent a1) ${URL}: one`], [`${P}PR merged #7: Fix on fix (agent a1) ${URL}: merged`, `${P}safe to close: Fix on fix (agent a1): done`]);
  assert.deepEqual(held, [`${P}PR merged #7: Fix on fix (agent a1) ${URL}: merged`, `${P}safe to close: Fix on fix (agent a1): done`]);
});

test('the chat and the log read a digested message as the events they always showed', () => {
  const held = [
    `${P}finished: Fix on fix (agent a1): one`,
    `${P}PR merged #7: Fix on fix (agent a1) ${URL}: merged`,
    `${P}archived a8`,
    `${P}archived a9`,
    `${P}refused ARCHIVE a4: that thread is archived`,
    `${P}refused ARCHIVE a5: that thread is archived`,
  ];
  const text = withHeld('How is it going?', held);
  assert.equal(text.split('\n').length, 5);
  assert.deepEqual(splitHeld(text), {
    words: 'How is it going?',
    lines: [`${P}PR merged #7: Fix on fix (agent a1) ${URL}`, `${P}finished: Fix on fix (agent a1): one`, `${P}archived a8`, `${P}archived a9`, `${P}refused ARCHIVE a4: that thread is archived`, `${P}refused ARCHIVE a5: that thread is archived`],
  });
  const entries = [
    { n: 0, kind: 'you', text: 'You are the lead…', at: 0 },
    { n: 1, kind: 'you', text, at: 60 },
    { n: 2, kind: 'claude', text: 'Well.', at: 61 },
  ];
  const name = (id) => ({ a8: 'Old One', a9: 'Old Two', a4: 'Gone One', a5: 'Gone Two' })[id];
  assert.deepEqual(
    chatItems(entries, { leadId: 'L', name }).map((i) => i.text),
    ['#7 merged', 'Fix finished', 'Archived Old One', 'Archived Old Two', "Didn't archive Gone One: that thread is archived", "Didn't archive Gone Two: that thread is archived", 'How is it going?', 'Well.'],
  );
  // The log has what the app did from its own record, with its times: the same line in a digest isn't a second row.
  const did = [{ at: 30_000, line: `${P}archived a8` }, { at: 31_000, line: `${P}archived a9` }];
  assert.deepEqual(
    leadLog(entries, did, [], EMPTY_DESK, name).map((r) => r.text),
    ["#7 merged", "Didn't archive Gone One: that thread is archived", "Didn't archive Gone Two: that thread is archived", 'Archived Old Two', 'Archived Old One'],
  );
});

// ---- the measured burst ----

/** Twelve pieces of work, each built, reviewed, merged and cleaned up, as
 *  the lines their lead is owed (made-up names). */
function burst() {
  const out = [];
  for (let i = 1; i <= 12; i++) {
    const [t, r, b, pr] = [`t${i}`, `r${i}`, `work-${i}`, 200 + i];
    const url = `https://github.com/acme/shop/pull/${pr}`;
    out.push(
      `${P}finished: Work ${i} on ${b} (agent ${t}): Wrote the change and its tests`,
      `${P}PR opened #${pr}: Work ${i} on ${b} (agent ${t}) ${url}: Wrote the change and its tests`,
      `${P}finished: Review Work ${i} on ${b} (agent ${r}): VERDICT: PASS`,
      `${P}safe to close: Review Work ${i} on ${b} (agent ${r}): VERDICT: PASS`,
      `${P}CI passed #${pr}: Work ${i} on ${b} (agent ${t}) ${url}: every check passed`,
      `${P}merged #${pr}`,
      `${P}PR merged #${pr}: Work ${i} on ${b} (agent ${t}) ${url}: merged`,
      `${P}safe to close: Work ${i} on ${b} (agent ${t}): ✅ Safe to close`,
      `${P}archived ${r}`,
      `${P}archived ${t}`,
      `${P}removed the worktree on ${b}`,
    );
    if (i % 3 === 0) out.push(`${P}refused ARCHIVE ${r}: that thread is archived`);
  }
  return out;
}

test('a dozen pieces of work landing while the lead is busy: 136 lines come to 15, and every PR, thread and worktree is still named', () => {
  const lines = burst();
  assert.equal(lines.length, 136);
  const out = digest(lines);
  assert.equal(out.length, 15);
  assert.ok(out.join('\n').length < lines.join('\n').length / 4);
  const text = out.join('\n');
  for (let i = 1; i <= 12; i++) {
    assert.match(text, new RegExp(`PR merged #${200 + i}: Work ${i} on work-${i} \\(agent t${i}\\)`));
    assert.match(text, new RegExp(`\\bt${i}\\b[^\\n]*`));
    assert.match(text, new RegExp(`removed the worktrees on [^\\n]*\\bwork-${i}\\b`));
    assert.match(text, new RegExp(`archived [^\\n]*\\br${i}\\b`));
  }
  assert.match(text, /refused ARCHIVE r3, r6, r9, r12: that thread is archived/);
});

// ---- refusals that need nothing ----

const ctx = (over = {}) => ({
  level: 3,
  top: false,
  leadId: 'L',
  projectId: 'p',
  running: 0,
  maxTasks: 2,
  hold: null,
  branches: new Set(),
  threads: { a1: { projectId: 'p', archived: true, safe: true }, a2: { projectId: 'p', archived: false, safe: false } },
  nudges: () => 0,
  asked: () => false,
  worktrees: { fix: { main: false, clean: false, busy: false } },
  ...over,
});
const refusal = (action, reason) => ({ kind: 'refused', action, reason });
const refused = (action) => {
  const d = decide(action, ctx());
  assert.equal(d.ok, false);
  return refusal(action, d.reason);
};

test("a lead isn't woken to hear that what it asked for is so already, or is Observatory's to do", () => {
  const quiet = [
    refused({ kind: 'archive', agentId: 'a1', why: '' }),
    refused({ kind: 'archive', agentId: 'gone', why: '' }),
    refused({ kind: 'ask', what: 'archive', agentId: 'a1', why: '' }),
    refused({ kind: 'remove', branch: 'landed', why: '' }),
    refused({ kind: 'remove', branch: '/r-wt/landed', why: '' }),
    refusal({ kind: 'archive', agentId: 'a2', why: '' }, archiveHoldLine(archiveHold({ own: false, pinned: false, flagged: false, open: false, queued: false, draft: false, rested: 16 * 60_000 }))),
    refusal({ kind: 'archive', agentId: 'a2', why: '' }, archiveHoldLine(archiveHold({ own: true, pinned: true, flagged: false, open: false, queued: false, draft: false, rested: 0 }))),
    refusal({ kind: 'merge', pr: 7, why: '' }, askRefusal({ number: 7, ours: true, state: 'merged' }, 7)),
    refusal({ kind: 'ask', what: 'merge', pr: 7, why: '' }, askRefusal({ number: 7, ours: true, state: 'merged' }, 7)),
  ];
  // What the app saw start, and the branches this lead's own log names.
  const named = namedIn([`${P}started landed (agent a7)`, `${P}removed the worktree on /r-wt/landed`, `${P}finished: Old on older (agent gone): done`, 'archived typo', `${P}refused ARCHIVE typo: no thread has that id`]);
  assert.deepEqual([[...named.threads], [...named.branches]], [['a7', 'gone'], ['landed', '/r-wt/landed', 'older']]);
  const knew = { thread: (id) => named.threads.has(id), branch: (b) => named.branches.has(b) };
  for (const r of quiet) assert.equal(reportWakes(r, knew), false, r.reason);
  // A thread or a branch nothing ever showed may be a slip of the lead's: it hears now.
  assert.deepEqual(quiet.map((r) => reportWakes(r)), [false, true, false, true, true, false, false, false, false]);
  assert.equal(reportWakes(refused({ kind: 'archive', agentId: 'typo', why: '' }), knew), true);
  assert.equal(reportWakes(refused({ kind: 'remove', branch: 'other', why: '' }), knew), true);
  assert.deepEqual(
    quiet.map((r) => r.reason),
    [
      'that thread is archived',
      'no thread has that id',
      'that thread is archived',
      'no worktree on landed in this project',
      'no worktree at /r-wt/landed in this project',
      "it isn't a task you started and it finished 16m ago, so the user may not have read it: Observatory archives it in about 14m if it's still at rest, don't ARCHIVE it again",
      "the user pinned it: it's theirs to close, don't ARCHIVE it again",
      '#7 is already merged',
      '#7 is already merged',
    ],
  );
});

test('a refusal that leaves something undone still wakes it', () => {
  const loud = [
    // The same words, where the thing asked for didn't happen.
    refused({ kind: 'nudge', agentId: 'a1', message: 'go on' }),
    refused({ kind: 'nudge', agentId: 'gone', message: 'go on' }),
    refused({ kind: 'reply', agentId: 'a1', answer: 'yes' }),
    refused({ kind: 'archive', agentId: 'a2', why: '' }),
    refused({ kind: 'remove', branch: 'fix', why: '' }),
    refusal({ kind: 'merge', pr: 7, why: '' }, askRefusal({ number: 7, ours: true, state: 'closed' }, 7)),
    refusal({ kind: 'merge', pr: 7, why: '' }, askRefusal(null, 7)),
    refusal({ kind: 'start', branch: 'fix', brief: '' }, 'fix is already a worktree in this project'),
    refusal({ kind: 'archive', agentId: 'a2', why: '' }, 'no such agent'),
  ];
  for (const r of loud) {
    assert.equal(needsNothing(r, { thread: () => true, branch: () => true }), false, r.reason);
    assert.equal(reportWakes(r, { thread: () => true, branch: () => true }), true, r.reason);
  }
  assert.equal(reportWakes({ kind: 'answered', ask: { kind: 'ask', what: 'merge', pr: 7, why: '' }, yes: true }), true);
  assert.equal(reportWakes({ kind: 'archived', agentId: 'a1' }), false);
});
