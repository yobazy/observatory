// A lead's turns played through the app's own runners (support/leadApp.mjs),
// GitHub and the daemon faked: what reaches them, and what the lead hears.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEAD, settled, start } from './support/leadApp.mjs';

const PUSHED = 'b'.repeat(40);
/** GitHub with these PRs open and green, merging what it's asked to. */
function github(...numbers) {
  const merged = new Set();
  const gh = (cmd, a) => {
    if (cmd === 'gh_repo_pr_merge') return merged.add(a.number) && 'squash';
    if (cmd !== 'gh_repo_pr') return null;
    const pr = {
      number: a.number,
      url: `https://github.com/acme/shop/pull/${a.number}`,
      state: merged.has(a.number) ? 'MERGED' : 'OPEN',
      isDraft: false,
      isCrossRepository: false,
      headRepository: { nameWithOwner: 'acme/shop' },
      headRefOid: HEAD,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      isMergeQueueEnabled: false,
      commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }] } } } }] },
    };
    return { nameWithOwner: 'acme/shop', pullRequest: numbers.includes(a.number) ? pr : null };
  };
  return Object.assign(gh, { merged });
}
const merges = (app) => app.went('gh_repo_pr_merge').map((a) => [a.path, a.number, a.head]);
const OVERTAKEN = 'you were sent a message before Observatory got to it; write it again if it still holds';

test("a MERGE of a PR with no worktree goes to GitHub from the project's main checkout, at the commit seen green", async () => {
  const app = await start({ github: github(428) });
  app.says('MERGE #428: checks pass');
  app.says('Merging it.');
  await app.rests();
  assert.deepEqual(merges(app), [['/r', 428, HEAD]]);
  assert.deepEqual(app.did(), ['[observatory] merged #428']);
  // The same turn, seen again: once only.
  await app.later(6_000);
  assert.equal(merges(app).length, 1);
});

test('"wait, don\'t merge" that reaches the lead before its MERGE was acted on stops it', async () => {
  const app = await start({ github: github(12) });
  app.says('MERGE #12: green');
  // The read of that turn is slow, and your words land meanwhile.
  let open;
  app.gate = new Promise((r) => (open = r));
  await app.rests();
  app.told('Wait, do not merge #12 yet');
  app.works();
  app.gate = null;
  open();
  await settled();
  app.says('OK, holding it.');
  await app.rests();
  assert.deepEqual(merges(app), []);
  assert.deepEqual(app.did(), [`[observatory] refused MERGE #12: ${OVERTAKEN}`]);
});

test("a MERGE overtaken only by Observatory's own lines, or another thread's question, still goes", async () => {
  for (const line of ['[observatory] finished: A on a (agent a1)', '[question from session "Fix login"]\nWhich branch?']) {
    const app = await start({ github: github(12) });
    app.says('MERGE #12: green');
    app.told(line);
    app.says('Noted.');
    await app.rests();
    assert.equal(merges(app).length, 1, line);
  }
});

test('lowering the level while a reply is carried out stops what is left of it, the merge being looked up included', async () => {
  const gh = github(12, 13);
  const app = await start({ github: gh });
  app.github = (cmd, a) => {
    if (cmd === 'gh_repo_pr' && a.number === 12) app.m.setLeadLevel('p', app.m.allCards().p.lead, 1);
    return gh(cmd, a);
  };
  app.says('MERGE #12: green\nMERGE #13: green');
  await app.rests();
  assert.deepEqual(merges(app), []);
  const why = 'this lead is at Watch (1); merging PRs needs Merge and release (4)';
  assert.deepEqual(app.did(), [`[observatory] refused MERGE #12: ${why}`, `[observatory] refused MERGE #13: ${why}`]);
});

test("raising the level doesn't carry out what was written before it", async () => {
  const app = await start({ level: 3, github: github(13) });
  // Written in a turn still under way, at a time before the raise.
  app.says('MERGE #13: green');
  app.m.setLeadLevel('p', app.m.allCards().p.lead, 4);
  await app.rests();
  assert.deepEqual(merges(app), []);
  assert.deepEqual(app.did(), [`[observatory] refused MERGE #13: ${OVERTAKEN}`]);
});

test("Yes on an ASK merges the project's own PR, not the parent repo's with the same number on a worktree", async () => {
  const wt = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
  const pr = (url) => ({ w1: { kind: 'found', at: Date.now(), branch: 'fix', pr: { number: 12, url, headOid: PUSHED, state: 'open', checks: 'failing', failing: ['build'], failedChecks: [] } } });
  const yes = async (url) => {
    const app = await start({ level: 3, worktrees: wt, prs: pr(url), github: github(12) });
    app.says('ASK merge #12: you asked for it');
    await app.rests();
    const [o] = app.m.leadActs().history;
    await app.m.answerLeadAsk('L', o.n, o.asks[0], true, o.at);
    assert.deepEqual(app.went('gh_pr_merge'), []);
    return merges(app);
  };
  assert.deepEqual(await yes('https://github.com/PARENT/shop/pull/12'), [['/r', 12, HEAD]]);
  // Its own: your Yes goes for the commit you could see.
  assert.deepEqual(await yes('https://github.com/acme/shop/pull/12'), [['/r', 12, PUSHED]]);
});

test('a restart in the middle of carrying lines out is told, not left unanswered', async () => {
  const app = await start({ github: github(12) });
  app.github = () => new Promise(() => {}); // The app quits while GitHub is asked.
  app.says('MERGE #12: green');
  await app.rests();
  const again = await start({ storage: new Map(app.storage), github: github(12) });
  assert.match(again.toLead(), /Observatory restarted while carrying out MERGE #12: check which of them went through/);
  assert.deepEqual(merges(again), []);
});

test("a lead is woken once, not over and over, for lines the app can't read", async () => {
  const app = await start();
  const queued = () => app.asked('QueuePrompt').length + app.went('send_input').length;
  app.says('START: nothing to start.');
  await app.rests();
  await new Promise((r) => setTimeout(r, 400));
  const once = queued();
  assert.ok(once > 0);
  app.told('[observatory] refused');
  app.says('START: as I said, nothing.');
  await app.rests();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(queued(), once);
  assert.equal(app.did().length, 2);
});

// ---- REMOVE ----

const folder = (id, branch, path) => ({ [id]: { id, project_id: 'p', path, branch, is_main: false } });
const clean = (head, over = {}) => ({ head, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, ahead: 0, baseAhead: 4, lastCommit: null, ...over });
const landed = (over = {}) => ({ head: HEAD, known: true, inMain: false, prs: [{ number: 436, state: 'MERGED', holds: true }], ...over });
const MOMENT = 'moment-2026-12-19t09-19-42-556z';

/** The lead REMOVEs `name`, with what the app knows and what GitHub says. */
async function remove(name, { wt = folder('w1', name, `/r-wt/${name}`), prs = {}, git = clean(HEAD), says = landed(), keep = null, agents = {}, during } = {}) {
  const app = await start({
    level: 3,
    worktrees: wt,
    prs,
    git: { w1: git },
    agents,
    github: async (cmd) => {
      if (cmd === 'cleanup_check') return { keep };
      if (cmd !== 'gh_worktree_landed') return null;
      during?.(app);
      if (says instanceof Error) throw says;
      return says;
    },
  });
  app.says(`REMOVE ${name}: merged, clean, no thread left`);
  await app.rests();
  return { said: app.did(), removed: app.asked('DeleteWorktree').map((a) => a.id), looked: app.went('gh_worktree_landed').map((a) => a.path), checked: app.went('cleanup_check')[0] };
}

test("a worktree whose merged PR the app has forgotten, or never could know, is removed once GitHub says its commit landed", async () => {
  // As on 2026-12-19, minutes after the app restarted: no PR known.
  const gone = await remove(MOMENT);
  assert.deepEqual([gone.said, gone.removed, gone.looked], [[`[observatory] removed the worktree on ${MOMENT}`], ['w1'], [`/r-wt/${MOMENT}`]]);
  // git is held to the very commit GitHub was asked about.
  assert.deepEqual([gone.checked.head, gone.checked.merged], [HEAD, true]);
  // gh couldn't say at the last look.
  assert.equal((await remove(MOMENT, { prs: { w1: { kind: 'unavailable', reason: 'no network', at: 1 } } })).removed.length, 1);
  // On no branch, by its folder's name; on a branch no PR has; in main already.
  assert.equal((await remove('428', { wt: folder('w1', 'detached @ dbcebee', '/scratch/land/428') })).removed.length, 1);
  assert.equal((await remove('check/430')).removed.length, 1);
  assert.equal((await remove('old', { says: landed({ inMain: true, prs: [] }) })).removed.length, 1);
});

test("work GitHub doesn't show landed stays, with the true reason", async () => {
  const no = async (o) => {
    const r = await remove('fix', o);
    assert.deepEqual(r.removed, []);
    return r.said[0].replace('[observatory] refused REMOVE fix: ', '');
  };
  const prs = (...list) => ({ says: landed({ prs: list }) });
  assert.equal(await no(prs({ number: 447, state: 'OPEN', holds: true })), 'its last commit (aaaaaaa) is in #447, which is still open');
  assert.equal(await no(prs({ number: 9, state: 'CLOSED', holds: true })), 'its last commit (aaaaaaa) is in #9, which was closed without merging');
  assert.equal(await no(prs({ number: 12, state: 'MERGED', holds: false })), "its last commit (aaaaaaa) isn't in what #12 merged");
  assert.equal(await no(prs()), "its last commit (aaaaaaa) isn't in main or in a merged PR");
  assert.equal(await no({ says: landed({ known: false, prs: [] }) }), "its last commit (aaaaaaa) isn't on GitHub, so nothing there has it");
  assert.equal(await no({ says: new Error('gh took too long to answer') }), "couldn't check whether its work has merged: gh took too long to answer");
  assert.equal(await no({ git: clean(HEAD, { unstaged: 1 }) }), 'fix has uncommitted changes');
  // Its PR merged, then more was committed: the PR alone isn't enough.
  const after = { w1: { kind: 'found', at: Date.now(), pr: { number: 12, state: 'merged', headOid: PUSHED, checks: 'passing', failing: [] } } };
  assert.equal(await no({ prs: after, ...prs({ number: 12, state: 'MERGED', holds: false }) }), "its last commit (aaaaaaa) isn't in what #12 merged");
});

test('a thread at work there, before GitHub is asked or by the time it answers, or changes git finds at the last, keep it', async () => {
  const thread = (status) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: null, status, status_changed_at: 1, archived: false, alive: true, unseen: false } });
  const busy = ['[observatory] refused REMOVE fix: a thread is still working in fix'];
  const before = await remove('fix', { agents: thread('running') });
  assert.deepEqual([before.said, before.removed, before.looked], [busy, [], []]);
  const meanwhile = await remove('fix', { agents: thread('finished'), during: (app) => app.put('a1', { status: 'running' }) });
  assert.deepEqual([meanwhile.said, meanwhile.removed], [busy, []]);
  const dirty = await remove('fix', { keep: 'it has uncommitted changes' });
  assert.deepEqual([dirty.said, dirty.removed], [['[observatory] refused REMOVE fix: it has uncommitted changes'], []]);
});

// ---- a task's report, and Codex's finish ----

const task = (over = {}) => ({ leadId: 'L', projectId: 'p', batchId: 'b', taskId: 't', branch: 'fix', at: Date.now() - 900_000, told: true, reports: true, agentId: 'a1', ...over });
const withTask = (rec) => new Map([['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, tasks: [rec] })]]);
const worker = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, ...over } });
const FIX = folder('w1', 'fix', '/r-wt/fix');

test('a DONE line that lands in the log after the thread stopped reaches the lead, once, though it was archived meanwhile; and it is not lost', async () => {
  const entries = [{ n: 1, kind: 'claude', text: 'Pushing now.', at: 60 }];
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: worker(), turns: (cmd) => (cmd === 'thread_transcript' ? entries : null) });
  app.put('a1', { status: 'finished', status_changed_at: 70 });
  await settled();
  entries.push({ n: 2, kind: 'claude', text: 'DONE done: #441 ready | evidence: CI passed', at: 70 });
  app.put('a1', { archived: true });
  await app.later(3_000);
  assert.equal(app.m.leadActs().tasks[0].report?.summary, '#441 ready');
  app.m.setState((s) => ({ agents: { L: s.agents.L } }));
  await app.later(60_000);
  await app.later(60_000);
  assert.equal(app.m.leadActs().tasks[0].escalated, undefined);
  assert.equal(app.m.leadActs().tasks[0].closed, true);
  assert.equal(app.toLead().split('DONE done').length - 1, 1);
});

test('a thread that vanishes mid-work is lost, once', async () => {
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: worker(), turns: () => [] });
  app.m.setState((s) => ({ agents: { L: s.agents.L } }));
  await app.later(1_000);
  await app.later(31_000);
  await app.later(31_000);
  assert.equal(app.m.leadActs().tasks[0].escalated, 'lost');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(app.toLead().split('lost: fix on fix').length - 1, 1);
});

test('a thread removed by the lead with its worktree is not lost', async () => {
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: worker({ status: 'finished', status_changed_at: 50 }), git: { w1: clean(HEAD) }, turns: () => [], github: (cmd) => (cmd === 'cleanup_check' ? { keep: null } : cmd === 'gh_worktree_landed' ? landed() : null) });
  app.says('REMOVE fix: merged');
  await app.rests();
  app.m.setState((s) => ({ agents: { L: s.agents.L } }));
  await app.later(60_000);
  await app.later(60_000);
  assert.equal(app.m.leadActs().tasks[0].escalated, undefined);
});

test('a Codex thread shown finished mid-turn is told once its turn ends, over a restart too, and one whose CLI is gone at once', async () => {
  let open = true;
  const turns = (cmd) => (cmd === 'thread_turn' ? { number: 1, open, prompt: 'x', started: 1, last: 2, steps: [], dropped: 0, said: 'Done.', interrupted: false } : []);
  const told = (app) => app.toLead().split('finished: Fix on fix').length - 1;
  const boot = (o = {}) => start({ worktrees: FIX, agents: worker({ kind: 'codex', ...o.agent }), turns, ...o });
  const app = await boot();
  app.put('a1', { status: 'finished' });
  await app.later(6_000);
  assert.equal(told(app), 0);
  const again = await boot({ storage: new Map(app.storage), agent: { status: 'finished' } });
  await again.later(6_000);
  assert.equal(told(again), 0);
  open = false;
  await again.later(6_000);
  assert.equal(told(again), 1);
  // The same turn read as finished again isn't news.
  again.put('a1', { status: 'running' });
  again.put('a1', { status: 'finished' });
  await again.later(6_000);
  assert.equal(told(again), 1);
  open = true;
  const dead = await boot();
  dead.put('a1', { status: 'finished', alive: false });
  await settled();
  assert.equal(told(dead), 1);
});

test("a thread's log that never closes its turn isn't read for ever once its CLI is gone", async () => {
  let reads = 0;
  const turns = (cmd) => (cmd === 'thread_turn' ? { number: 1, open: true } : (reads++, [{ n: 1, kind: 'claude', text: 'working', at: 2 }]));
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: worker({ kind: 'codex' }), turns });
  app.put('a1', { status: 'finished', status_changed_at: 70, alive: false });
  for (let i = 0; i < 8; i++) await app.later(16_000);
  assert.equal(reads, 4);
});
