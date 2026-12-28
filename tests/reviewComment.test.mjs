// A failed review by something that isn't a thread, known only by its comment
// on GitHub (S204): the rules (standingVerdict, reviewFailed.ts), on what was
// really said on #644, #664 and #667, then the app's own runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { builderOf, commentIn, standingVerdict } from '../src/nebula/reviewFailed.ts';
import { pcServe, settled, start } from './support/leadApp.mjs';

// ---- as they were ----

const REAL = {
  644: {
    commits: ['f6075b758dd39b49a9b87b317425bac9d2945104 2026-12-25T20:27:10Z', 'ee9415b8384136765875973ccaba4ca87e91950c 2026-12-25T20:33:00Z', '3292c4d7acd65b47672b02b00cf697d6e3220479 2026-12-25T21:50:10Z', 'c672a2c73dbef7ce67a7991e37bb8f7df8adfc72 2026-12-25T21:58:56Z'],
    comments: [
      ['2026-12-25T20:41:03Z', 8075955127, '**Review: not merging yet.** The button and the quote fix hold up, but the `askedByThread` change breaks two things that work on main. I ran main and this branch side by side on the same entries.'],
      ['2026-12-25T20:43:28Z', 8076001273, "**Not merging yet: the three problems in the [earlier review comment](https://github.com/yobazy/observatory/pull/644#issuecomment-8075955127) still apply at ee9415b8.** No commits have landed since that comment. I traced each problem through this head's code and did not re-run the comment's side-by-side test.\n\nVERDICT: FAIL"],
      ['2026-12-25T22:01:22Z', 8077444819, '**All three review points are fixed at c672a2c7**, with main merged in.'],
      ['2026-12-25T22:07:50Z', 8077565400, '**Good to merge: all three blocking problems from the earlier reviews are fixed at c672a2c7, and I found no new ones.**\n\nVERDICT: PASS'],
    ],
  },
  664: {
    commits: ['fdb88aa0a7ecaf5a847a56f81cda0866b6de0ce9 2026-12-26T04:20:51Z', 'e153bc2dd04cd9499fbc6f5911e29109d1cff6a2 2026-12-26T04:28:25Z', 'c4c551ed44011d21a51cd18057409d3a932ae11b 2026-12-26T10:49:21Z'],
    comments: [
      ['2026-12-26T04:33:24Z', 8084615968, '**Not merging yet: New task can name the wrong project after New project….**'],
      ['2026-12-26T04:46:38Z', 8084839860, "**Don't merge yet: New task can name one project and start in another after New project… or Clone from URL….**\n\nVERDICT: FAIL"],
      ['2026-12-26T10:56:45Z', 8091284544, "**Fresh review of c4c551ed: the project New task names is now the one Start uses.** Done by a separate agent that didn't write the fix.\n\nVERDICT: PASS"],
    ],
  },
  667: {
    commits: ['668a7dd22007eb2ecefdedbc61a3e001be0b2b18 2026-12-26T07:54:48Z', 'bfe64321c55b8b5a9569afbbf28759c2c0d7a1b2 2026-12-26T07:56:21Z', 'c888e8875e42e3ff44aa3afc23904e5024902757 2026-12-26T10:40:01Z'],
    comments: [
      ['2026-12-26T08:04:35Z', 8088248966, '**Review: one fix needed, not merged** (at bfe64321)'],
      ['2026-12-26T08:05:42Z', 8088268724, "**One fix is needed before merge: × can dismiss failed tasks it doesn't name.**\n\nVERDICT: FAIL"],
      ['2026-12-26T10:40:04Z', 8090996050, 'Fixed in c888e887: × shows only when the batch has a single task (`dismissable` in `board.ts`), with a test for a batch where every task failed.'],
      ['2026-12-26T10:45:20Z', 8091087623, '**No blocking problems: the earlier × dismissal bug is fixed at c888e887.**\n\nVERDICT: PASS'],
    ],
  },
};
/** The pull request as GitHub had it at `when`. */
function asOf(n, when, more = {}) {
  const url = `https://github.com/yobazy/observatory/pull/${n}`;
  const comments = REAL[n].comments.filter((c) => c[0] <= when).map(([createdAt, id, body]) => ({ author: { login: 'yobazy' }, authorAssociation: 'OWNER', createdAt, body, url: `${url}#issuecomment-${id}`, ...more }));
  const commits = REAL[n].commits.map((c) => c.split(' ')).filter((c) => c[1] <= when).map(([oid, committedDate]) => ({ oid, committedDate }));
  return { number: n, url, state: 'OPEN', headRefName: 'fix', isCrossRepository: false, comments, commits };
}
const stands = (...a) => Number(standingVerdict(asOf(...a))?.url.split('-').at(-1)) || null;

test('what was said on #644, #664 and #667 stands until a newer commit or a pass', () => {
  for (const [n, commented] of Object.entries(REAL)) {
    const [first, second] = commented.comments;
    assert.equal(stands(n, first[0]), first[1], `the first on #${n}`);
    assert.equal(stands(n, second[0]), second[1], `the second on #${n}`);
    const fixed = commented.commits.at(-1).split(' ')[1];
    assert.equal(stands(n, fixed), null, `#${n} was pushed to`);
    assert.equal(stands(n, '2027'), null, `#${n} passed`);
  }
});

test('only the repo owner’s own account is heard', () => {
  const at = REAL[664].comments[1][0];
  assert.ok(stands(664, at));
  assert.ok(stands(664, at, { author: { login: 'YoBazy' } }), 'GitHub’s names ignore case');
  for (const more of [{ author: { login: 'mallory' }, authorAssociation: 'NONE' }, { author: { login: 'mallory' }, authorAssociation: 'COLLABORATOR' }, { author: { login: 'mallory' } }, { author: null }, { authorAssociation: 'CONTRIBUTOR' }, { isMinimized: true }]) assert.equal(stands(664, at, more), null, JSON.stringify(more));
  // Nor can a stranger's pass take the owner's words back.
  const pr = asOf(664, at);
  pr.comments.push({ author: { login: 'mallory' }, authorAssociation: 'NONE', createdAt: '2026-12-26T05:00:00Z', body: 'Review: PASS', url: 'x' });
  assert.ok(standingVerdict(pr));
});

test('a review of the commit before, posted after a push, is left', () => {
  const pr = asOf(644, REAL[644].comments[1][0]);
  pr.commits.push({ oid: '3292c4d7acd65b47672b02b00cf697d6e3220479', committedDate: '2026-12-25T20:43:00Z' });
  assert.equal(standingVerdict(pr), null);
  // Naming where a bug came from isn't naming what was reviewed.
  pr.comments.at(-1).body = 'Review: FAIL\n\nThe order changed in ee9415b8, and nothing sorts it since.';
  assert.ok(standingVerdict(pr));
  assert.equal(standingVerdict({ ...pr, state: 'MERGED' }), null);
  assert.equal(standingVerdict({ ...pr, commits: undefined }), null);
});

test('which commit a review is of is what it opens with, not one it mentions', () => {
  const one = (commits, at, body) => standingVerdict({ number: 1, url: 'https://github.com/yobazy/observatory/pull/1', state: 'OPEN', commits: commits.map((c) => ({ oid: c.split(' ')[0].padEnd(40, '0'), committedDate: c.split(' ')[1] })), comments: [{ author: { login: 'yobazy' }, authorAssociation: 'OWNER', createdAt: at, body, url: 'u' }] });
  // On #564: about the newest commit, with an aside on the review before.
  const aside = '**Not yet: the feature is sound, but merging it now turns `npm test` red on main. It needs a rebase and one line less.**\n\n**Checked:** I read the whole diff. The three blocking findings from the review at e169661f (focus, Start another, PR wording) are fixed in the code.\n\nVERDICT: FAIL';
  assert.ok(one(['e169661f 2026-12-24T01:10:28Z', 'fc43aaed 2026-12-24T03:40:39Z'], '2026-12-24T03:53:44Z', aside));
  // On #647: posted four seconds after the commit that answers it.
  const before = '**VERDICT: FAIL** at `b7837644c99b6bc3dc2f78e3e4687d1ea0d183de`, by an independent reviewer agent.\n\nThe next commit answers the first three.';
  const commits = ['b7837644c99b6bc3dc2f78e3e4687d1ea0d183de 2026-12-25T20:56:20Z', '97384c2c 2026-12-25T21:54:18Z'];
  assert.equal(one(commits, '2026-12-25T21:54:22Z', before), null);
  assert.ok(one(commits.slice(0, 1), '2026-12-25T21:54:22Z', before));
});

// ---- the app's own runner ----

const URL = 'https://github.com/acme/shop/pull/12';
const OID = 'a'.repeat(40);
const trees = { w1: { id: 'w1', project_id: 'p', path: '/r-wt/fix', branch: 'fix', is_main: false } };
const agent = (id, name, prompt, more = {}) => ({ id, name, worktree_id: 'w1', kind: 'claude', session_id: `s-${id}`, status: 'finished', status_changed_at: 50, archived: false, alive: true, unseen: false, recent_prompts: [{ text: prompt, submitted_at: 40 }], ...more });

function github() {
  const pc = { disk: new Map(), asked: 0, at: Date.now(), body: "**Don't merge yet: the total is wrong.**\n\nVERDICT: FAIL", id: 900, login: 'acme', who: 'OWNER', more: {}, by: {} };
  pc.as = (cmd, a) => {
    if (cmd === 'review_record_read') return { ...structuredClone(pc.disk.get(a.agent) ?? { rev: 0, record: null }), now: Date.now() };
    if (cmd === 'review_record_write') return (pc.disk.get(a.agent)?.rev ?? 0) === a.rev && !!pc.disk.set(a.agent, { rev: a.rev + 1, record: structuredClone(a.record) });
    if (cmd === 'review_records') return { now: Date.now(), records: [] };
    if (cmd === 'thread_origins') return pc.by;
    if (cmd !== 'gh_pr_comments') return undefined;
    pc.asked++;
    const comments = [{ author: { login: pc.login }, authorAssociation: pc.who, viewerDidAuthor: true, createdAt: new Date(pc.at).toISOString(), body: pc.body, url: `${URL}#issuecomment-${pc.id}` }];
    return { number: 12, url: URL, state: 'OPEN', headRefName: 'fix', isCrossRepository: false, comments, commits: [{ oid: OID, committedDate: new Date(pc.at - 60_000).toISOString() }], ...pc.more };
  };
  pc.record = () => pc.disk.get('p-pr12')?.record;
  return pc;
}
/** What prs.ts found when it last looked the pull request up. */
const found = (pc, more = {}) => ({ w1: { kind: 'found', branch: 'fix', at: Date.now(), pr: { number: 12, url: URL, title: 'Cart total', state: 'open', checks: 'passing', failing: [], pending: [], threads: [], headOid: OID, base: 'main', verdict: { pass: false, problems: null, at: pc.at }, committedAt: pc.at - 60_000, ...more } } });
const open = (pc, { b, agents, ...more } = {}) => start({ failed: true, queue: true, machine: pc.as, worktrees: trees, ...more, agents: { B: agent('B', 'Cart total', 'Fix the cart total', b), ...agents } });
const says = async (pc, ...copies) => {
  pc.at = Date.now();
  for (const c of copies) c.m.setState({ prs: found(pc) });
  await settled();
};
const typed = (id, ...copies) => copies.flatMap((c) => c.went('send_input').filter((a) => JSON.stringify(a).includes(`"${id}"`)).map((a) => a.data).filter((d) => d.includes('review of #12')));
const looks = async (c, n = 6) => {
  for (let i = 0; i < n; i++) await c.later(11_000);
};

test('a comment that keeps a pull request out reaches its builder once, over a restart too', async () => {
  const pc = github();
  const app = await open(pc);
  await looks(app, 2);
  assert.equal(pc.asked, 0, 'nothing is asked of GitHub until a verdict shows');
  await says(pc, app);
  await looks(app);
  const got = typed('B', app);
  assert.equal(got.length, 1);
  assert.ok(got[0].includes(`${URL}#issuecomment-900`) && got[0].includes("Don't merge yet: the total is wrong."));
  assert.equal(pc.asked, 1);
  const again = await open(pc, { storage: app.storage, prs: found(pc) });
  await looks(again);
  assert.deepEqual(typed('B', again), []);
  // A newer one is another verdict.
  pc.id = 901;
  await says(pc, again);
  await looks(again);
  assert.equal(typed('B', again).length, 1);
});

test('nobody else’s comment, a pass, an old commit’s or a fork’s sends anything', async () => {
  for (const set of [{ login: 'mallory', who: 'COLLABORATOR' }, { login: 'mallory', who: 'NONE' }, { body: 'VERDICT: PASS' }, { more: { state: 'MERGED' } }, { more: { isCrossRepository: true } }, { more: { commits: [{ oid: OID, committedDate: '2999-01-01T00:00:00Z' }] } }, { more: { url: 'https://github.com/other/shop/pull/12' } }]) {
    const pc = Object.assign(github(), set);
    const app = await open(pc);
    await says(pc, app);
    await looks(app);
    assert.deepEqual([typed('B', app).length, app.toLead().includes('review of #12'), pc.asked], [0, false, 1], JSON.stringify(set));
  }
  // The look at the pull request says it's older than the commit, or it passed.
  for (const pr of [{ committedAt: Date.now() + 9e6 }, { state: 'merged' }, { verdict: null }]) {
    const pc = github();
    const app = await open(pc);
    pc.at = Date.now();
    app.m.setState({ prs: found(pc, pr) });
    await looks(app);
    assert.equal(pc.asked, 0, JSON.stringify(pr));
  }
});

test('one a review’s own thread left waits for that thread, and is sent once', async () => {
  const pc = github();
  pc.by = { R: { by: 'B' } };
  const app = await open(pc, { agents: { R: agent('R', 'Review PR 12', `Review PR #12 (${URL}) as a fresh reviewer: read the diff.`, { status: 'running', recent_prompts: [{ text: `Review PR #12 (${URL}) as a fresh reviewer: read the diff.`, submitted_at: 45 }] }), H: agent('H', 'Docs', 'Write the docs') } });
  await says(pc, app);
  await looks(app, 4);
  assert.deepEqual([typed('B', app).length, app.toLead().includes('review of #12')], [0, false]);
  app.put('R', { status: 'finished', status_changed_at: Date.now() });
  await looks(app);
  // Two are on the branch: only the review's thread knows which asked.
  assert.deepEqual([typed('B', app).length, typed('H', app).length, /several threads/.test(app.toLead())], [1, 0, false]);
});

test('with the builder archived, or several there, the lead hears once', async () => {
  for (const [more, why] of [[{ b: { archived: true } }, /\(Cart total\) is archived/], [{ agents: { H: agent('H', 'Docs', 'Write the docs') } }, /several threads are on its branch/]]) {
    const pc = github();
    const app = await open(pc, more);
    await app.rests();
    await says(pc, app);
    await looks(app);
    assert.match(app.toLead(), why);
    assert.deepEqual([typed('L', app).length, typed('B', app).length], [1, 0]);
  }
});

test('an app sends it; a server alone tells the lead, once an app has had its chance', async () => {
  const pc = github();
  const mac = await open(pc, { serve: pcServe() });
  const hand = await open(pc, { beside: mac, hand: true, storage: new Map() });
  await says(pc, mac, hand);
  for (let i = 0; i < 60; i++) for (const c of [hand, mac]) await c.later(5_500);
  assert.deepEqual([typed('B', mac).length, typed('B', hand).length, /review of #12/.test(hand.toLead())], [1, 0, false]);

  const alone = github();
  const app = await open(alone, { serve: pcServe() });
  app.dies();
  const serve = await open(alone, { beside: app, hand: true, storage: new Map() });
  await says(alone, serve);
  await looks(serve, 30);
  assert.doesNotMatch(serve.toLead(), /review of #12/);
  await looks(serve, 30);
  assert.match(serve.toLead(), /Cart total is on its branch, but didn't ask for the review/);
  assert.equal(typed('B', serve).length, 0);
});

test('one still queued when its builder is archived is said', async () => {
  const pc = github();
  const app = await open(pc);
  await app.rests();
  app.m.setState({ queue: { B: [{ id: 'x', text: 'first', at: 1, notBefore: Date.now() + 9e8 }] } });
  await says(pc, app);
  await looks(app, 3);
  assert.equal(app.m.getState().queue.B.length, 2);
  app.put('B', { archived: true });
  await looks(app);
  assert.match(app.toLead(), /Cart total, which built it, didn't take the message: it was archived/);
});

test('a comment’s builder was there before it was said', () => {
  const th = (id, at) => ({ id, name: id, worktree_id: 'w1', status: 'finished', status_changed_at: 1, archived: false, unseen: false, recent_prompts: [{ text: 'Fix it', submitted_at: at }] });
  const of = (...threads) => builderOf(commentIn('w1', 5_000_000_000_000), { headRefName: 'fix' }, { threads, worktrees: trees, listedAs: (p) => p, startedBy: () => null, leads: new Set(), all: true });
  assert.deepEqual(of(th('B', 1_000)), { agent: 'B' });
  assert.deepEqual(of(th('B', 1_000), th('N', 6_000_000_000_000)), { agent: 'B' });
  assert.deepEqual(of(th('N', 6_000_000_000_000)), { missing: 'none' });
});
