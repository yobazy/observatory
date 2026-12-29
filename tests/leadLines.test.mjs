import test from 'node:test';
import assert from 'node:assert/strict';
import { readsEvenly } from './support/speed.mjs';
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { parseActions, replyToAct, reportLine, runActions, runPasses, withoutActions } = await import('../src/nebula/leadActions.ts');
const { worktreeFacts } = await import('../src/nebula/leadWorktrees.ts');
const { markOf } = await import('../src/nebula/leadTurns.ts');
const { turnReplies } = await import('../src/nebula/leadChat.ts');

const wt = (id, branch, path, over = {}) => ({ id, project_id: 'p1', path, branch, is_main: false, ...over });
const clean = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0, baseAhead: 0 };
const merged = { kind: 'found', pr: { state: 'merged', headOid: 'c1' } };
const store = {
  worktrees: {
    w0: wt('w0', 'main', '/r', { is_main: true }),
    w1: wt('w1', 'detached @ f39f34d', '/r-worktrees/n8n-connector'),
    w2: wt('w2', 'wip', '/r-worktrees/wip'),
    w3: wt('w3', 'theirs', '/other/theirs', { project_id: 'p2' }),
    w4: wt('w4', 'twin', '/r-worktrees/a'),
    w5: wt('w5', 'detached @ abc1234', '/r-worktrees/twin/'),
  },
  prs: { w3: merged, w4: merged },
  git: { w0: clean, w1: clean, w2: { ...clean, baseAhead: 1 }, w3: clean, w4: { ...clean, baseAhead: 2, head: 'c1' }, w5: { ...clean, baseAhead: 3 } },
  agents: {},
};
const ctx = (over = {}) => ({ level: 4, top: false, leadId: 'lead1', projectId: 'p1', running: 0, maxTasks: 2, hold: null, branches: new Set(), threads: {}, nudges: () => 0, asked: () => false, worktrees: worktreeFacts(store, 'p1'), ...over });

async function carry(text, over = {}) {
  const removed = [];
  const run = await runActions(parseActions(text), {
    still: async () => null,
    context: () => ctx(),
    start: () => ({ why: null }),
    nudge: async () => {},
    name: (id) => id,
    archive: () => {},
    landed: async () => {
      throw new Error("its work hasn't merged");
    },
    remove: async (where) => void removed.push(where),
    merge: async () => {},
    ...over,
  });
  return { said: run.reports.map(reportLine), removed };
}

test("REMOVE takes a worktree's full path, and removes that worktree", async () => {
  // As the lead wrote it on 2026-12-18, and heard nothing.
  const path = await carry('REMOVE /r-worktrees/n8n-connector: detached at f39f34d, clean, its PRs merged');
  assert.deepEqual(path, { said: ['[observatory] removed the worktree on n8n-connector'], removed: ['/r-worktrees/n8n-connector'] });
  assert.deepEqual((await carry('REMOVE /r-worktrees/n8n-connector/: merged')).removed, ['/r-worktrees/n8n-connector']);
  assert.deepEqual((await carry('REMOVE n8n-connector: merged')).removed, ['/r-worktrees/n8n-connector']);
});

test("a path that isn't one of the project's finished worktrees is refused with the reason", async () => {
  const no = async (path) => {
    const r = await carry(`REMOVE ${path}: merged`);
    assert.deepEqual(r.removed, [], path);
    return r.said;
  };
  const refused = (path, why) => [`[observatory] refused REMOVE ${path}: ${why}`];
  assert.deepEqual(await no('/other/theirs'), refused('/other/theirs', 'no worktree at /other/theirs in this project'));
  assert.deepEqual(await no('/r-worktrees/wip'), refused('/r-worktrees/wip', "its work hasn't merged"));
  assert.deepEqual(await no('/r'), refused('/r', "that's the project's main checkout"));
  assert.deepEqual(await no('/r-worktrees/n8n-connector/src'), refused('/r-worktrees/n8n-connector/src', "that's a folder inside n8n-connector's worktree, not the worktree; REMOVE n8n-connector"));
  assert.deepEqual(await no('/r-worktrees/wip/../n8n-connector'), refused('/r-worktrees/wip/../n8n-connector', "write the worktree's path in full, without .."));
  assert.deepEqual(await no('~/n8n-connector'), refused('~/n8n-connector', "write the worktree's path in full, from /"));
  assert.deepEqual(await no('/r-worktrees/my folder'), refused('/r-worktrees/my folder', 'no worktree at /r-worktrees/my folder in this project'));
});

test("a name two worktrees go by is refused, and each one's path still names it", async () => {
  const both = await carry('REMOVE twin: merged');
  assert.deepEqual(both, { said: ['[observatory] refused REMOVE twin: two worktrees go by twin; give the path of the one you mean'], removed: [] });
  assert.deepEqual((await carry('REMOVE /r-worktrees/a: merged')).removed, ['/r-worktrees/a']);
  assert.deepEqual((await carry('REMOVE /r-worktrees/twin: merged')).said, ["[observatory] refused REMOVE /r-worktrees/twin: its work hasn't merged"]);
});

test("an action line the app can't read is refused, saying how to write it", async () => {
  const said = async (line) => (await carry(line)).said;
  assert.deepEqual(await said('MERGE 435: green'), ['[observatory] refused MERGE 435: green: write it as MERGE #<number>: <why>']);
  for (const line of ['MERGE #435', 'MERGE #0: green', 'MERGE #435 - green', 'MERGE #435 (green)', 'ASK merge #: no number', 'START : no branch', 'START fix-it:', 'START bad..branch: go', 'NUDGE a1:', 'REPLY : yes', 'ARCHIVE 01MA04GC3B1CV04YQ43ADJ6ZG5', 'ARCHIVE two words: safe', 'ASK archive : safe', 'REMOVE done', 'RELEASE -x: cut it', 'PASS shop:', 'REPORT:', '**MERGE #435:** green', '1. MERGE #435: green']) {
    const got = await said(line);
    assert.equal(got.length, 1, line);
    assert.match(got[0], /^\[observatory\] refused .*: write it /, line);
  }
});

test('words that only look like an action, and lines in a closed code block, are left alone', async () => {
  for (const text of ['MERGE #428 was refused because no worktree has its branch.', 'START with the tests.', 'Merge #12: done', 'MERGED #12: thanks', 'I can REMOVE it: say so', '```\nMERGE 12: x\nSTART x: y\n```', '````\n```\nMERGE #12: shown\n```\n````', '`MERGE #12: <why>`', '> MERGE #12: quoted'])
    assert.deepEqual(parseActions(text), [], text);
});

test('lines after a code block that never closes are refused, not dropped', async () => {
  const { said, removed } = await carry('Here:\n```\nnpm test\nREMOVE n8n-connector: merged');
  assert.deepEqual(removed, []);
  assert.deepEqual(said, ['[observatory] refused REMOVE n8n-connector: merged: write it outside a code block (one above it never closes)']);
});

test('one action that throws is refused, and the ones after it still run', async () => {
  const { said, removed } = await carry('START fix-it: Fix it.\nREMOVE n8n-connector: merged', {
    start: () => {
      throw new Error('the board is full');
    },
  });
  assert.deepEqual(said, ['[observatory] refused START fix-it: the board is full', '[observatory] removed the worktree on n8n-connector']);
  assert.deepEqual(removed, ['/r-worktrees/n8n-connector']);
});

test("the top lead hears why its lines other than PASS didn't run", async () => {
  const reports = await runPasses(parseActions('START x: y\nMERGE 12: x'), [], async () => assert.fail('nothing goes'));
  assert.deepEqual(reports.map(reportLine), [
    '[observatory] refused START x: the top lead acts only through project leads',
    '[observatory] refused MERGE 12: x: write it as MERGE #<number>: <why>',
  ]);
});

/** What's acted on of a lead at rest that said all this. */
const toAct = (said, acted, levelAt) => replyToAct({ status: 'finished', archived: false, status_changed_at: 7 }, { said, of: 7, status: 'finished' }, acted, levelAt);

test('every message of a turn is acted on, each once, and with nothing acted on yet only the last turn', () => {
  const said = turnReplies([
    { n: 1, kind: 'claude', text: 'START old: last turn', at: 10 },
    { n: 2, kind: 'you', text: 'merge it', at: 20 },
    { n: 3, kind: 'claude', text: 'MERGE #12: green', at: 21 },
    { n: 4, kind: 'steps', text: '', at: 22 },
    { n: 5, kind: 'claude', text: 'Merging it now.', at: 23 },
  ]);
  assert.deepEqual(toAct(said, { n: 1, at: 10 }), { n: 5, at: 23, upTo: { n: 5, at: 23, settled: said.map(markOf), last: markOf(said[2]), from: 10 }, texts: ['MERGE #12: green', 'Merging it now.'], overtaken: [] });
  // The first message was acted on before the last one landed.
  assert.deepEqual(toAct(said, { n: 3, at: 21 }).texts, ['Merging it now.']);
  assert.equal(toAct(said, { n: 5, at: 23 }), null);
  assert.deepEqual(toAct(said, undefined).texts, ['MERGE #12: green', 'Merging it now.']);
});

test("what's new goes by when it was said: a session that starts over is heard, and an older one brought back isn't carried out again", () => {
  const said = (n, at) => [{ n, text: 'MERGE #12: green', at }];
  assert.equal(toAct(said(2, 900), { n: 40, at: 500 }).texts.length, 1);
  assert.equal(toAct(said(41, 500), { n: 2, at: 900 }), null);
  // A mark from before times were kept goes by number, unless it's past the
  // end of the log: the session started over, and what it says may be done.
  assert.equal(toAct(said(41, 500), { n: 40 }).texts.length, 1);
  assert.equal(toAct(said(40, 500), { n: 40 }), null);
  assert.deepEqual(toAct(said(2, 900), { n: 50 }).overtaken, [{ text: 'MERGE #12: green', by: 'unsure' }]);
});

test('a turn read for the thread as it was before, at work or archived is not acted on', () => {
  const said = [{ n: 2, text: 'MERGE #12: green', at: 900 }];
  const lead = { status: 'finished', archived: false, status_changed_at: 7 };
  const of = (l, read) => replyToAct({ ...lead, ...l }, { said, of: read, status: 'finished' }, { n: 1, at: 1 });
  assert.ok(of({}, 7));
  assert.equal(of({}, 6), null);
  assert.equal(of({ status: 'running' }, 7), null);
  assert.equal(of({ status: 'needs_feedback' }, 7), null);
  assert.equal(of({ archived: true }, 7), null);
});

test("a reply that may be the one acted on, under another number, isn't acted on again, and one of a log that can't be placed is refused", () => {
  const act = (said, acted, session, since) => replyToAct({ status: 'finished', archived: false, status_changed_at: 7 }, { said, of: 7, status: 'finished', session }, acted, 0, since);
  const says = (n, at) => [{ n, text: 'MERGE #12: green', at }];
  const unsure = [{ text: 'MERGE #12: green', by: 'unsure' }];
  const was = { n: 3, at: 50, session: 'a' };
  // Another session has it over from the first, under any number.
  assert.equal(act(says(9, 50), was, 'b'), null);
  assert.equal(act(says(9, 49), was, 'b'), null);
  assert.deepEqual(act(says(1, 51), was, 'b').texts, ['MERGE #12: green']);
  // Same session: the same second, or a clock set back.
  assert.deepEqual(act(says(4, 50), was, 'a').overtaken, unsure);
  assert.deepEqual(act(says(4, 20), was, 'a').overtaken, unsure);
  assert.equal(act(says(2, 20), was, 'a'), null);
  // No times to go by, in another session.
  assert.deepEqual(act(says(1, 0), { n: 3, session: 'a' }, 'b').overtaken, unsure);
  // Said before the record began, and after.
  assert.deepEqual(act(says(4, 60), was, 'a', 60).overtaken, unsure);
  assert.deepEqual(act(says(4, 61), was, 'a', 60).texts, ['MERGE #12: green']);
});

test("the chat leaves out an action line with a path", () => {
  assert.equal(withoutActions('Done.\nREMOVE /r-worktrees/my folder: merged'), 'Done.');
});

test('ARCHIVE, MERGE and REMOVE take several at once when the reason is one, and each is carried out as its own line', () => {
  assert.deepEqual(parseActions('ARCHIVE a1, a2,a-3: merged\nMERGE #1, #2: green\nREMOVE fix, cart-badge: merged, clean'), [
    { kind: 'archive', agentId: 'a1', why: 'merged' },
    { kind: 'archive', agentId: 'a2', why: 'merged' },
    { kind: 'archive', agentId: 'a-3', why: 'merged' },
    { kind: 'merge', pr: 1, why: 'green' },
    { kind: 'merge', pr: 2, why: 'green' },
    { kind: 'remove', branch: 'fix', why: 'merged, clean' },
    { kind: 'remove', branch: 'cart-badge', why: 'merged, clean' },
  ]);
  // The chat leaves the line out of the lead's words, as it does one for one.
  assert.equal(withoutActions('Tidying.\nARCHIVE a1, a2: merged\nMERGE #1, #2: green\nREMOVE fix, cart-badge: merged\nDone.'), 'Tidying.\nDone.');
});

test("a list that isn't one is read as before: a path with a comma, a why with one, and a list with something else in it", () => {
  assert.deepEqual(parseActions('REMOVE /r wt/a, b: gone\nARCHIVE a1: fine, and done: yes'), [
    { kind: 'remove', branch: '/r wt/a, b', why: 'gone' },
    { kind: 'archive', agentId: 'a1', why: 'fine, and done: yes' },
  ]);
  assert.deepEqual(parseActions('ARCHIVE a1, b c: merged\nMERGE #1, 2: green\nNUDGE a1, a2: go on'), [
    { kind: 'unread', line: 'ARCHIVE a1, b c: merged', why: 'write it as ARCHIVE <agent id>: <why>' },
    { kind: 'unread', line: 'MERGE #1, 2: green', why: 'write it as MERGE #<number>: <why>' },
    { kind: 'unread', line: 'NUDGE a1, a2: go on', why: 'write it as NUDGE <agent id>: <message>' },
  ]);
});

test('a long list with no colon after it is refused whole, and read as fast as any line', () => {
  const list = (n) => `ARCHIVE ${Array.from({ length: n }, (_, i) => `a${i}`).join(',')} all merged`;
  const line = list(400);
  assert.equal(withoutActions(`Tidying.\n${line}`), `Tidying.\n${line}`);
  assert.deepEqual(parseActions(line), [{ kind: 'unread', line, why: 'write it as ARCHIVE <agent id>: <why>, or with several between commas and nothing else' }]);
  readsEvenly(withoutActions, (n) => `Tidying.\n${list(n)}`, 16_000);
  readsEvenly(parseActions, list, 16_000);
});

test('a thread, PR or branch named twice on one line is acted on once', () => {
  assert.deepEqual(parseActions('MERGE #7, #7, #8: green\nARCHIVE a1,a1: merged'), [
    { kind: 'merge', pr: 7, why: 'green' },
    { kind: 'merge', pr: 8, why: 'green' },
    { kind: 'archive', agentId: 'a1', why: 'merged' },
  ]);
});

test('whatever is put between ARCHIVE, MERGE or REMOVE and its colon, only what the line names is acted on, each once', () => {
  // A fixed seed, so a failure repeats.
  let a = 20261222;
  const r = () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const WORDS = { ARCHIVE: ['a1', 'a-2', 'b_3', 'done', 'verified'], MERGE: ['#1', '#22', '#333'], REMOVE: ['fix', 'cart-badge', 'feat/x.y'] };
  // None of these is an agent id, a PR's number or a branch.
  const JUNK = ['and a2', 'a1 a2', '#x', '#0', '', ' ', 'see #4', '~/wt', '/abs/path', 'a;b', 'the lot', '`a1`', '**a1**', 'a1.', '#1!', `${'x'.repeat(50)} y`];
  for (let i = 0; i < 2_000; i++) {
    const verb = pick(['ARCHIVE', 'MERGE', 'REMOVE']);
    const n = 1 + Math.floor(r() * 5);
    const junk = r() < 0.4;
    const items = Array.from({ length: n }, () => pick(WORDS[verb]));
    if (junk) items.splice(Math.floor(r() * (n + 1)), 0, pick(JUNK));
    const raw = items.join(pick([', ', ',', ',  ']));
    const line = `${verb} ${raw}: merged and verified, clean`;
    // A folder's path may hold commas and spaces: all of it is one worktree.
    const path = verb === 'REMOVE' && /^~?\//.test(raw);
    const got = parseActions(line);
    const named = new Set(items);
    const acted = got.filter((g) => g.kind !== 'unread').map((g) => (g.kind === 'archive' ? g.agentId : g.kind === 'merge' ? `#${g.pr}` : g.branch));
    // Never something the line doesn't name, never one thing twice.
    for (const t of acted) assert.ok(path ? t === raw.trimEnd() : named.has(t), `${line} acted on ${t}`);
    assert.equal(new Set(acted).size, acted.length, `${line} acted twice on one`);
    // A clean list is acted on whole; one with anything else in it not at all, unless it is one path.
    if (!junk) assert.deepEqual(acted, [...named], line);
    else if (!path) assert.deepEqual(acted, [], `${line} acted on part of a list`);
    for (const g of got) if (g.kind !== 'unread') assert.equal(g.why, 'merged and verified, clean', line);
  }
  // Words, not a list of ids: nothing is archived.
  assert.deepEqual(parseActions('ARCHIVE done and verified: clean').filter((g) => g.kind === 'archive'), []);
});

test('a list with something in it that the app can\'t read is refused, however long it is, and never dropped without a word', () => {
  const form = { ARCHIVE: 'ARCHIVE <agent id>: <why>', MERGE: 'MERGE #<number>: <why>', REMOVE: 'REMOVE <branch or worktree path>: <why>' };
  for (const line of [
    'REMOVE feat-a, feat-b, feat-c, /data/wt/feat-d: merged',
    'MERGE #12, #13, #14, 15: all green',
    'ARCHIVE a1, a2, a3, a4.: merged',
    'ARCHIVE a1, a2, a3 and a4: merged',
    'REMOVE a, b, c, d..: merged',
    'MERGE #7, #0: green',
  ])
  {
    const got = parseActions(line);
    assert.deepEqual(got.map((g) => [g.kind, g.line]), [['unread', line]], line);
    // A short one is told the form; a longer one, that a list takes nothing else.
    assert.ok([`write it as ${form[line.split(' ')[0]]}`, `write it as ${form[line.split(' ')[0]]}, or with several between commas and nothing else`].includes(got[0].why), got[0].why);
  }
  assert.equal(parseActions('MERGE #12, #13, #14, 15: all green')[0].why, 'write it as MERGE #<number>: <why>, or with several between commas and nothing else');
  // Words that only start like one stay words: the lead isn't asked to explain a sentence.
  for (const line of ['ARCHIVE the old ones, then the new ones: that is the plan', 'MERGE went fine this time, thanks to you: all good', 'REMOVE is refused, as before, for anything dirty: fine'])
    assert.deepEqual(parseActions(line), [], line);
});

test('a list written any wrong way is refused, never dropped without a word; a sentence that only starts like one stays words', () => {
  const list = (verb) => `write it as ${{ ARCHIVE: 'ARCHIVE <agent id>: <why>', MERGE: 'MERGE #<number>: <why>', REMOVE: 'REMOVE <branch or worktree path>: <why>' }[verb]}, or with several between commas and nothing else`;
  for (const line of [
    'MERGE 12, 13, 14, 15: all green',
    'ARCHIVE `a1`, `a2`, `a3`, `a4`: merged',
    'REMOVE feat..a, b, c, d: merged',
    'ARCHIVE a1, a2:merged',
    'ARCHIVE a1, a2',
    'MERGE #7, #8, #9, #10',
    'ARCHIVE a1, a2 — merged',
    'ARCHIVE a1, a2 (merged)',
    'ARCHIVE a1, a2, a3 and a4: merged',
    'ARCHIVE a1, a2 and a3: merged',
    'MERGE #1, #2 and #3: all green',
    'MERGE #1, #2, #3 all green',
    'MERGE #1 , #2 , #3: x',
    'MERGE PR #1, PR #2: green',
    'REMOVE feat-a, feat-b and feat-c: merged',
    'ARCHIVE "a1", "a2", "a3", "a4": merged',
    'ARCHIVE [a1], [a2], [a3], [a4]: merged',
    'MERGE PR#12, PR#13, PR#14, PR#15: green',
    'MERGE PRs #12, #13, #14: all green',
    'ARCHIVE threads a1, a2, a3: merged',
    'REMOVE worktrees feat-a, feat-b, feat-c: merged',
    // Numbered or bold, and wrong besides.
    '1. MERGE 1, 2: ok',
    '1. ARCHIVE a1, a2',
    '**ARCHIVE a1, a2**',
  ])
    assert.deepEqual(parseActions(line), [{ kind: 'unread', line, why: list(line.replace(/^[\d.* ]+/, '').split(' ')[0]) }], line);
  // A colon in a list's reason could set off more of the list, in any wrapping: none of it is carried out, and the lead hears why.
  for (const line of [
    'MERGE #1, #2: ok, #3: ok', 'ARCHIVE a1, a2: merged, a3: merged', 'MERGE #1, #2, #3: ok, #4: ok', 'REMOVE feat-a, feat-b: merged, feat-c: stale', 'MERGE #1, #2: ok; #3: ok', 'MERGE #1, #2: ok and #3: ok',
    'MERGE #1, #2: green, and #3: green', 'MERGE #1, #2: ok — #3: ok', 'ARCHIVE a1, a2: ok (a3: gone)', 'MERGE #1, #2: ok #3: ok', 'MERGE #1, #2: ok,#3: ok', 'MERGE #1,#2: green,#3: green', 'MERGE #1, #2: ok.#3: ok',
    'MERGE #1, #2: ok, (#3): ok', 'MERGE #1, #2: ok, `#3`: ok', 'MERGE #1, #2: ok, “#3”: ok', 'MERGE #1, #2: ok, __#3__: ok', 'MERGE #1, #2: ok,\t#3:\tok', 'MERGE #1, #2: ok, #3:', 'MERGE #1, #2: #3: ok',
    'REMOVE feat-a, feat-b: merged, ~/w/feat-c: x', 'MERGE #1, #2: green: all checks passed',
  ]) {
    assert.deepEqual(parseActions(line), [{ kind: 'unread', line, why: 'give a list one reason with no colon in it, or write a line for each' }], line);
  }
  // Refused, and still in the lead's words.
  for (const line of ['MERGE #1, #2: ok, #3: ok', 'ARCHIVE a1, a2: merged, “a3”: gone']) assert.equal(withoutActions(`Tidying.\n${line}`), `Tidying.\n${line}`);
  // A colon inside a word of the reason sets nothing off.
  assert.equal(parseActions('MERGE #1, #2: green at 12:30, see https://ci.example/run/7').length, 2);
  for (const line of ['1. ARCHIVE a1, a2: merged', '**ARCHIVE a1, a2: merged**', '2) MERGE #7, #8: green'])
    assert.deepEqual(parseActions(line), [{ kind: 'unread', line, why: 'write it at the start of its line, with no number or bold' }], line);
  // The chat leaves out what's carried out; a list that is neither carried out nor refused stays in the lead's words.
  for (const line of ['MERGE feat-a, feat-b, feat-c, feat-d: all green', 'ARCHIVE feat/a, feat/b, feat/c, feat/d: merged', 'MERGE PR#3,  a1:all green']) {
    assert.deepEqual(parseActions(line), [], line);
    assert.equal(withoutActions(`Tidying.\n${line}`), `Tidying.\n${line}`);
  }
  assert.equal(withoutActions('Tidying.\n- ARCHIVE a1, a2: merged\nMERGE #1,#2: green'), 'Tidying.');
  assert.equal(withoutActions('Tidying.\nMERGE #7, #07: green\nARCHIVE a1, a1: merged'), 'Tidying.');
  // A sentence about a worktree, not a list of them.
  for (const line of ['REMOVE done, worktree gone', 'REMOVE failed, branch unmerged']) assert.deepEqual(parseActions(line), [], line);
  // In a code block that never closes, a list is refused as one line is.
  assert.deepEqual(parseActions('```\nARCHIVE a1, a2: merged'), [{ kind: 'unread', line: 'ARCHIVE a1, a2: merged', why: 'write it outside a code block (one above it never closes)' }]);
  for (const line of [
    'MERGE #12, then archive its threads once it lands: that is the order',
    'REMOVE main, of course, is never allowed: it is the main checkout',
    'ARCHIVE the old ones, then the new ones: that is the plan',
    'MERGE is what I would do next, once the checks are green',
    'ARCHIVE nothing yet, the user is still reading them all',
    'MERGE conflict, re-running the checks now',
    'ARCHIVE later, follow-up is still open',
    'ARCHIVE a1, agent-2 is still running',
    'MERGE blocked, CI-red on #12',
    'MERGE failed, retrying.',
    'MERGE done, archiving.',
    'REMOVE skipped, dirty.',
    'ARCHIVE done, verified.',
    'MERGE both, now',
    'REMOVE failed, the worktree is dirty, retrying',
    'REMOVE failed and retried',
    'ARCHIVE can wait, a1 and a2 are still being read',
  ])
    assert.deepEqual(parseActions(line), [], line);
  // #7 and #07 are one PR.
  assert.deepEqual(parseActions('MERGE #01, #1: green'), [{ kind: 'merge', pr: 1, why: 'green' }]);
  // And as fast as any line, with no colon to end on.
  assert.equal(parseActions(`MERGE ${'12, '.repeat(20_000)}and so on for a long while`).length, 1);
  assert.deepEqual(parseActions(`ARCHIVE ${'a,'.repeat(20_000)} b c`), []);
  assert.equal(parseActions(`REMOVE x ${'and '.repeat(20_000)}`).length <= 1, true);
  assert.deepEqual(parseActions(`MERGE x${' '.repeat(40_000)}y, z`), []);
  assert.equal(parseActions(`MERGE #1, #2: ${'a'.repeat(200_000)}`).length, 2);
  assert.equal(parseActions(`MERGE #1, #2: ok ${'a: '.repeat(50_000)}`).length, 1);
  assert.equal(parseActions(`MERGE #1, #2: ok ${')'.repeat(100_000)}x: y`).length, 1);
  assert.equal(withoutActions(`MERGE #1, #2: ${'a:'.repeat(100_000)}b`), '');
  const long = [
    (n) => `MERGE ${'12, '.repeat(n)}and so on for a long while`,
    (n) => `ARCHIVE ${'a,'.repeat(n)} b c`,
    (n) => `REMOVE x ${'and '.repeat(n)}`,
    (n) => `MERGE x${' '.repeat(n)}y, z`,
    (n) => `MERGE #1, #2: ${'a'.repeat(n)}`,
    (n) => `MERGE #1, #2: ok ${'a: '.repeat(n)}`,
    (n) => `MERGE #1, #2: ok ${')'.repeat(n)}x: y`,
    (n) => `MERGE #1, #2: ${'a:'.repeat(n)}b`,
  ];
  for (const make of long) for (const read of [parseActions, withoutActions]) readsEvenly(read, make, 40_000, `${read.name}, ${make}`);
  // Numbers too long to count aren't taken for one another: refused.
  assert.deepEqual(parseActions('MERGE #9007199254740993, #9007199254740992: ok').map((g) => g.kind), ['unread']);
  assert.deepEqual(parseActions('MERGE #9007199254740993: ok').map((g) => g.kind), ['unread']);
});
