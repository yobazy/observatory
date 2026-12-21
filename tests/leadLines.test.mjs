import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { parseActions, replyToAct, reportLine, runActions, runPasses, withoutActions } = await import('../src/nebula/leadActions.ts');
const { claim, newRecord, parseRecord } = await import('../src/nebula/leadRecord.ts');
const { actedOn } = await import('../src/nebula/leadTurns.ts');
const { worktreeFacts } = await import('../src/nebula/leadWorktrees.ts');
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
  assert.deepEqual(toAct(said, { n: 1, at: 10 }), { n: 5, at: 23, texts: ['MERGE #12: green', 'Merging it now.'], overtaken: [] });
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

/** Claims what's left to act on until nothing is, as the runner does, and
 *  returns the texts it would run, and the record's mark after. */
const claimAll = (said, acted, session = 'a', since = 0) => {
  const ran = [];
  const refused = [];
  let record = { ...newRecord(0, false, acted), since };
  for (let turns = 0; ; turns++) {
    assert.ok(turns < 20, 'the same replies are claimed again and again');
    const turn = replyToAct({ status: 'finished', archived: false, status_changed_at: 7 }, { said, of: 7, status: 'finished', session }, record.acted ?? undefined, 0, record.since);
    if (!turn) return { ran, refused, acted: record.acted };
    ran.push(...turn.texts);
    refused.push(...turn.overtaken.map((o) => o.text));
    // Written to disk and read back.
    record = parseRecord(JSON.parse(JSON.stringify({ ...claim(record, 'me', 0, actedOn(turn), []) })));
  }
};
const reply = (n, at) => ({ n, text: `reply ${n}`, at });

test('replies whose times are out of order are each claimed once', () => {
  // The browser preview's marketing-site lead, as it was on 2026-12-21.
  const said = [reply(2, 1797886648), reply(4, 1797885988)];
  for (const acted of [undefined, { n: 0, at: 1 }, { n: 2, at: 1797886648, session: 'a' }]) {
    const { ran, refused } = claimAll(said, acted);
    const all = [...ran, ...refused];
    assert.equal(new Set(all).size, all.length, all.join());
    assert.ok(all.includes('reply 4'));
  }
});

test('whatever the clock does in a session, each of its replies is claimed once and none is missed', () => {
  const times = [50, 100, 200];
  for (const a of times) for (const b of times) for (const c of times) for (const d of times) {
    const said = [reply(1, a), reply(3, b), reply(5, c), reply(7, d)];
    const all = [];
    let acted = { n: 0, at: 1, session: 'a' };
    // One, or two, more of them there at each look.
    for (const upTo of [1, 3, 4]) {
      const got = claimAll(said.slice(0, upTo), acted);
      all.push(...got.ran, ...got.refused);
      acted = got.acted;
    }
    assert.deepEqual(all.sort(), said.map((r) => r.text), `at ${[a, b, c, d]}`);
  }
});

test("a clock set back, then another session: neither what the first said, copied or brought back, runs again", () => {
  const first = [reply(2, 200), reply(4, 50)];
  const { acted } = claimAll(first, { n: 0, at: 1, session: 'a' });
  // Carried over into the next session's log, under other numbers.
  assert.deepEqual(claimAll([{ ...first[0], n: 9 }], acted, 'b').ran, []);
  // What the next one says itself is refused once, not lost, and then runs.
  const next = claimAll([reply(1, 60)], acted, 'b');
  assert.deepEqual([next.ran, next.refused], [[], ['reply 1']]);
  assert.deepEqual(claimAll([reply(1, 60), reply(3, 70)], next.acted, 'b').ran, ['reply 3']);
  // The first one brought back.
  const back = claimAll(first, next.acted, 'a');
  assert.deepEqual([back.ran, back.refused], [[], []]);
  assert.deepEqual(claimAll([...first, reply(6, 300)], next.acted, 'a').ran, ['reply 6']);
});

test('a session whose replies are renumbered lower is still heard', () => {
  const { acted } = claimAll([reply(2, 100), reply(40, 200)], { n: 0, at: 1, session: 'a' });
  assert.deepEqual(claimAll([reply(1, 210)], acted).ran, ['reply 1']);
});

test("the chat leaves out an action line with a path", () => {
  assert.equal(withoutActions('Done.\nREMOVE /r-worktrees/my folder: merged'), 'Done.');
});
