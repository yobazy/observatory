import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { parseActions, replyToAct, reportLine, runActions, runPasses, withoutActions } = await import('../src/nebula/leadActions.ts');
const { worktreeFacts } = await import('../src/nebula/leadWorktrees.ts');
const { turnReplies } = await import('../src/nebula/leadChat.ts');

const wt = (id, branch, path, over = {}) => ({ id, project_id: 'p1', path, branch, is_main: false, ...over });
const clean = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0, baseAhead: 0 };
const merged = { kind: 'found', pr: { state: 'merged' } };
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
  git: { w0: clean, w1: clean, w2: { ...clean, baseAhead: 1 }, w3: clean, w4: clean, w5: { ...clean, baseAhead: 3 } },
  agents: {},
};
const ctx = (over = {}) => ({ level: 4, top: false, leadId: 'lead1', projectId: 'p1', running: 0, maxTasks: 2, hold: null, branches: new Set(), threads: {}, nudges: () => 0, asked: () => false, worktrees: worktreeFacts(store, 'p1'), ...over });

async function carry(text, over = {}) {
  const removed = [];
  const run = await runActions(parseActions(text), {
    context: () => ctx(),
    start: () => ({ why: null }),
    nudge: async () => {},
    name: (id) => id,
    archive: () => {},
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
  assert.deepEqual(await no('/r-worktrees/wip'), refused('/r-worktrees/wip', "wip's PR hasn't merged"));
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
  assert.deepEqual((await carry('REMOVE /r-worktrees/twin: merged')).said, ["[observatory] refused REMOVE /r-worktrees/twin: twin's PR hasn't merged"]);
});

test("an action line the app can't read is refused, saying how to write it", async () => {
  const said = async (line) => (await carry(line)).said;
  assert.deepEqual(await said('MERGE 435: green'), ['[observatory] refused MERGE 435: green: write it as MERGE #<number>: <why>']);
  for (const line of ['MERGE #435', 'MERGE #0: green', 'MERGE #435 - green', 'ASK merge #: no number', 'START : no branch', 'START fix-it:', 'START bad..branch: go', 'NUDGE a1:', 'REPLY : yes', 'ARCHIVE 01MA04GC3B1CV04YQ43ADJ6ZG5', 'ARCHIVE two words: safe', 'ASK archive : safe', 'REMOVE done', 'RELEASE -x: cut it', 'PASS shop:', 'REPORT:', '**MERGE #435:** green', '1. MERGE #435: green']) {
    const got = await said(line);
    assert.equal(got.length, 1, line);
    assert.match(got[0], /^\[observatory\] refused .*: write it /, line);
  }
});

test('words that only look like an action, and lines in a closed code block, are left alone', async () => {
  for (const text of ['MERGE #428 was refused because no worktree has its branch.', 'START with the tests.', 'Merge #12: done', 'MERGED #12: thanks', 'I can REMOVE it: say so', '```\nMERGE 12: x\nSTART x: y\n```', '`MERGE #12: <why>`', '> MERGE #12: quoted'])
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

test('actions in an earlier message of the same turn are carried out too, each once', () => {
  const lead = { status: 'finished', archived: false };
  const entries = [
    { n: 1, kind: 'claude', text: 'START old: last turn', at: 10 },
    { n: 2, kind: 'you', text: 'merge it', at: 20 },
    { n: 3, kind: 'claude', text: 'MERGE #12: green', at: 21 },
    { n: 4, kind: 'steps', text: '', at: 22 },
    { n: 5, kind: 'claude', text: 'Merging it now.', at: 23 },
  ];
  const reply = { n: 5, text: 'Merging it now.', at: 23, turn: turnReplies(entries) };
  const texts = (acted, at) => replyToAct(lead, reply, acted, at)?.texts ?? null;
  assert.deepEqual(texts(1, 10), ['MERGE #12: green', 'Merging it now.']);
  // The first message was acted on before the last one landed.
  assert.deepEqual(texts(3, 21), ['Merging it now.']);
  assert.deepEqual(texts(5, 23), null);
  // With nothing acted on yet, only the last turn counts.
  assert.deepEqual(texts(undefined), ['MERGE #12: green', 'Merging it now.']);
});

test("a turn Observatory's queued lines overtook is still carried out; one your words overtook is refused, not dropped", () => {
  const lead = { status: 'finished', archived: false };
  const after = (you) => {
    const entries = [
      { n: 3, kind: 'claude', text: 'MERGE #12: green', at: 21 },
      { n: 4, kind: 'you', text: you, at: 22 },
      { n: 5, kind: 'claude', text: 'Noted.', at: 23 },
    ];
    const r = replyToAct(lead, { n: 5, text: 'Noted.', at: 23, turn: turnReplies(entries) }, 1, 10);
    return [r.texts, r.overtaken];
  };
  assert.deepEqual(after('[observatory] finished: A on a (agent a1)'), [['MERGE #12: green', 'Noted.'], []]);
  assert.deepEqual(after('Wait, not yet.\n\n[observatory] finished: A on a (agent a1)'), [['Noted.'], ['MERGE #12: green']]);
});

test("a lead whose session started over, numbering its replies from 0 again, is still heard", () => {
  const lead = { status: 'finished', archived: false };
  const reply = { n: 2, text: 'MERGE #12: green', at: 900 };
  assert.deepEqual(replyToAct(lead, reply, 40, 500)?.texts, ['MERGE #12: green']);
  // One from before what was acted on stays done.
  assert.equal(replyToAct(lead, { ...reply, at: 400 }, 40, 500), null);
});

test("the chat leaves out an action line with a path", () => {
  assert.equal(withoutActions('Done.\nREMOVE /r-worktrees/my folder: merged'), 'Done.');
});
