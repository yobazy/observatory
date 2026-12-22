// A lead's turns played through the app's own runners (support/leadApp.mjs),
// GitHub and the daemon faked: what reaches them, and what the lead hears.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEAD, settled, start, until } from './support/leadApp.mjs';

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
  const app = await start({ github: github(428), worktrees: folder('1', 'other', '/r-wt/other') });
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

/** Two MERGEs, and what happens while GitHub is asked about the first. */
async function during(what, text = 'MERGE #12: green\nMERGE #13: green') {
  const gh = github(12, 13);
  const app = await start({ github: gh });
  let done = false;
  app.github = async (cmd, a) => {
    if (cmd === 'gh_repo_pr' && a.number === 12 && !done) {
      done = true;
      await what(app);
    }
    return gh(cmd, a);
  };
  app.says(text);
  await app.rests();
  await settled();
  return app;
}

test('your words, an interrupt or the lead being stopped while GitHub is asked stop the merge and the rest of the reply', async () => {
  const both = (why) => [12, 13].map((n) => `[observatory] refused MERGE #${n}: ${why}`);
  const told = await during((app) => (app.told('WAIT, do not merge'), app.works()));
  assert.deepEqual([merges(told), told.did()], [[], both(OVERTAKEN)]);
  const queued = await during((app) => app.m.setState({ queue: { L: [{ id: 'q1', text: 'WAIT, do not merge' }] } }));
  assert.deepEqual([merges(queued), queued.did()], [[], both(OVERTAKEN)]);
  const esc = await during((app) => (app.stops(), app.put('L', { status_changed_at: 999 })));
  assert.deepEqual([merges(esc), esc.did()], [[], both('you were interrupted before Observatory got to it; write it again if it still holds')]);
  assert.deepEqual(merges(await during((app) => app.put('L', { archived: true }))), []);
  // Its session was cleared, and what you said with it.
  const cleared = await during((app) => {
    app.log.length = 0;
    app.told('WAIT');
    app.says('OK.');
  });
  assert.deepEqual([merges(cleared), cleared.did()[0]], [[], "[observatory] refused MERGE #12: Observatory couldn't read what you were told since; write it again if it still holds"]);
  // Another lead took over the project.
  assert.deepEqual(merges(await during((app) => app.m.saveCard('p', { lead: { agentId: 'L2', level: 4 } }))), []);
  // Not only a merge: anything after it in the reply.
  const next = await during((app) => {
    app.told('WAIT');
    app.works();
  }, 'MERGE #12: green\nSTART fix-cart: Fix the cart.');
  assert.deepEqual(next.did(), [`[observatory] refused MERGE #12: ${OVERTAKEN}`, `[observatory] refused START fix-cart: ${OVERTAKEN}`]);
  // Observatory's own lines setting it to work again change nothing.
  assert.equal(merges(await during((app) => (app.told('[observatory] finished: A on a (agent a1)'), app.works()))).length, 2);
});

test('an interrupt right after a MERGE line, or words of yours still in the queue, stop it', async () => {
  const esc = await start({ github: github(12) });
  esc.says('MERGE #12: green');
  esc.stops();
  await esc.rests();
  assert.deepEqual(merges(esc), []);
  const app = await start({ github: github(12) });
  app.says('MERGE #12: green');
  app.m.setState({ queue: { L: [{ id: 'q1', text: 'WAIT, do not merge' }] } });
  await app.rests();
  assert.deepEqual([merges(app), app.did()], [[], []]);
  // Once it has them, the line is refused.
  app.m.setState({ queue: {} });
  app.told('WAIT, do not merge');
  app.works();
  app.says('OK.');
  await app.rests();
  assert.deepEqual([merges(app), app.did()], [[], [`[observatory] refused MERGE #12: ${OVERTAKEN}`]]);
});

test('a merge gh gave up on, though it went through, is said to have merged', async () => {
  const gh = github(12);
  const app = await start({
    github: (cmd, a) => {
      const r = gh(cmd, a);
      if (cmd === 'gh_repo_pr_merge') throw new Error('gh took too long to answer');
      return r;
    },
  });
  app.says('MERGE #12: green');
  await app.rests();
  assert.deepEqual(app.did(), ['[observatory] merged #12']);
});

test('ASK merge is asked of GitHub: one that has closed is refused, not put to you', async () => {
  const app = await start({ level: 3, github: github(12) });
  app.says('ASK merge #12: green\nASK merge #99: green');
  await app.rests();
  assert.deepEqual(app.m.leadActs().history[0].asks.map((a) => a.pr), [12]);
  assert.deepEqual(app.did(), ['[observatory] refused ASK merge #99: no open PR #99 in this project']);
  // Closed by the time you say Yes.
  app.github = () => ({ nameWithOwner: 'acme/shop', pullRequest: null });
  const [o] = app.m.leadActs().history;
  await assert.rejects(app.m.answerLeadAsk('L', o.n, o.asks[0], true, o.at), /no open PR #12/);
  assert.deepEqual(merges(app), []);
});

test("after an update, a lead whose session had started over gets an answer, and is heard from then on", async () => {
  const app = await start({ storage: new Map([['observatory.leadActions', JSON.stringify({ acted: { L: 50 } })]]), records: new Map(), github: github(12) });
  app.says('MERGE #12: green');
  await app.rests();
  assert.deepEqual([merges(app), app.did()], [[], ["[observatory] refused MERGE #12: Observatory can't tell whether it carried this out before; write it again if it still holds"]]);
  app.time.t = Date.now() / 1_000;
  app.says('MERGE #12: green');
  await app.rests();
  // Once the lead has been told of the last one.
  await until(() => merges(app).length === 1);
});

test("a Codex lead, whose status changes without its time, stops at your words too", async () => {
  const codex = (app) => app.put('L', { kind: 'codex' });
  // While GitHub is asked; and with the words in its log before its status moves at all.
  for (const moves of [true, false]) {
    const app = await during((x) => {
      codex(x);
      x.told('WAIT, do not merge');
      if (moves) x.put('L', { status: 'running' });
    });
    assert.deepEqual(merges(app), [], String(moves));
  }
  // Between its turn's end and the read of it.
  const app = await start({ github: github(12) });
  codex(app);
  app.says('MERGE #12: green');
  let open;
  app.gate = new Promise((r) => (open = r));
  app.put('L', { status: 'finished' });
  await settled();
  app.told('WAIT, do not merge');
  app.put('L', { status: 'running' });
  open();
  app.gate = null;
  await settled();
  app.says('OK.');
  app.put('L', { status: 'finished' });
  await settled();
  assert.deepEqual([merges(app), app.did()], [[], [`[observatory] refused MERGE #12: ${OVERTAKEN}`]]);
});

test("a turn whose log can't be read at first is acted on once it can", async () => {
  const app = await start({ github: github(12) });
  app.says('MERGE #12: green');
  app.gate = Promise.reject(new Error('pc is out of reach'));
  app.gate.catch(() => {});
  await app.rests();
  await app.later(5_000);
  app.gate = null;
  assert.equal(merges(app).length, 0);
  await app.later(16_000);
  assert.equal(merges(app).length, 1);
});

test("raising the level doesn't carry out what was written before it", async () => {
  const app = await start({ level: 3, github: github(13) });
  // Written in a turn still under way, at a time before the raise.
  app.says('MERGE #13: green');
  app.m.setLeadLevel('p', app.m.allCards().p.lead, 4);
  await app.rests();
  assert.deepEqual(merges(app), []);
  assert.deepEqual(app.did(), ['[observatory] refused MERGE #13: your level changed before Observatory got to it; write it again if it still holds']);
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
  app.dies();
  const { records } = app;
  const again = await start({ storage: new Map(app.storage), records: new Map(records), github: github(12) });
  // A lead on another machine isn't listed until that machine is in.
  const { L } = again.m.getState().agents;
  await again.later(56_000);
  assert.match(again.toLead(), /Observatory restarted while carrying out MERGE #12: it can't tell which of them went through, so it won't run them again/);
  assert.deepEqual(merges(again), []);
  const far = await start({ storage: new Map(app.storage), records: new Map(records), github: github(12), state: { agents: {} } });
  await far.later(56_000);
  assert.doesNotMatch(far.toLead(), /Observatory restarted/);
  far.m.setState({ agents: { L } });
  await settled();
  assert.match(far.toLead(), /Observatory restarted while carrying out MERGE #12/);
});

test("a lead is woken once, not over and over, for lines the app can't read", async () => {
  const app = await start();
  const typed = (words) => app.went('send_input').some((a) => a.data.includes(words));
  app.says('START: nothing to start.');
  await app.rests();
  await until(() => typed('refused START: nothing to start.'));
  app.told('[observatory] refused');
  app.says('START: as I said, nothing.');
  await app.rests();
  // It waits with the routine lines for the next thing the lead hears.
  await until(() => app.m.deskRecord('L').held.some((l) => l.includes('refused START: as I said')));
  assert.equal(typed('as I said'), false);
});

test("a thread the daemon wouldn't archive isn't said to be archived", async () => {
  const done = worker({ status: 'finished', status_changed_at: 50 });
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: done, daemon: (what) => (what === 'ArchiveAgent' ? new Error('no such agent') : null), turns: (cmd) => (cmd === 'thread_turn' ? { number: 1, said: '✅ Safe to close', saidEnd: '✅ Safe to close', steps: [] } : []) });
  app.says('ARCHIVE a1: done');
  await app.rests();
  assert.deepEqual(app.did(), ['[observatory] refused ARCHIVE a1: no such agent']);
});

test("a message that reaches the lead's log after its thread came to rest is acted on at a later look", async () => {
  const app = await start({ github: github(12) });
  app.says('On it.');
  await app.rests();
  app.says('MERGE #12: green');
  await app.later(4_000);
  assert.equal(merges(app).length, 1);
});

test("a new lead's first turn is heard, though Observatory's own line reached it before that was read", async () => {
  const app = await start({ github: github(12), daemon: (what) => (what === 'CreateAgent' ? { Agent: 'N' } : null) });
  const lead = await app.m.startProjectLead('p', { model: 'x', notes: 'n.md' });
  app.m.saveCard('p', { lead: { ...app.m.allCards().p.lead, level: 4 } });
  app.log.length = 0;
  const now = Math.floor(Date.now() / 1000);
  app.log.push({ n: 0, kind: 'you', text: 'You are the lead', at: now }, { n: 1, kind: 'claude', text: 'MERGE #12: green', at: now + 1 }, { n: 2, kind: 'you', text: '[observatory] finished: A on a (agent a1)', at: now + 2 }, { n: 3, kind: 'claude', text: 'Noted.', at: now + 3 });
  const { L } = app.m.getState().agents;
  app.m.setState({ agents: { [lead.agentId]: { ...L, id: lead.agentId, status: 'finished', status_changed_at: 9, archived: false } } });
  await settled();
  assert.equal(merges(app).length, 1);
});

test("the top lead's lines that yours overtook are refused too", async () => {
  const app = await start({ state: { prefs: { topLead: { agentId: 'L', path: '/r', model: 'x', notes: '' } } } });
  app.m.saveCard('p', { lead: undefined });
  app.says('PASS shop: fix the cart');
  app.told('No, leave it.');
  app.says('OK.');
  await app.rests();
  await until(() => app.toLead().includes('refused PASS shop: you were sent a message'));
});

// The top lead `L`, over a project whose own lead is `S`, on pc.
const TOP = { prefs: { topLead: { agentId: 'L', path: '/r', model: 'x', notes: '' }, machineList: [{ name: 'pc', url: 'x' }] } };
const shopLead = { id: 'S', name: 'Lead shop', worktree_id: 'w0', kind: 'claude', session_id: null, status: 'finished', status_changed_at: 1, archived: false, alive: true };
const heldRoster = (app) => app.record().held.filter((l) => l.startsWith('[observatory] leads:'));

test("the top lead isn't sent its list of leads again when pc's threads arrive late, and a lead that stops waits for your next message", async () => {
  const one = await start({ leadId: 'S', agents: { S: shopLead }, state: { ...TOP, hubs: { pc: { state: 'connected', loaded: true } } } });
  await until(() => one.record().roster === '[observatory] leads: Lead shop (/r)');
  // Opened again: until pc answers, its lead isn't listed.
  one.dies();
  const two = await start({ leadId: 'S', records: one.records, state: { ...TOP, hubs: { pc: { state: 'connecting', loaded: false } } } });
  await two.later(60_000);
  assert.deepEqual([heldRoster(two), two.toLead()], [[], '']);
  two.m.setState((s) => ({ agents: { ...s.agents, S: shopLead }, hubs: { pc: { state: 'connected', loaded: true } } }));
  await two.later(60_000);
  assert.deepEqual([heldRoster(two), two.toLead()], [[], '']);
  // It stops for real: held, not sent, then with your words.
  two.put('S', { archived: true });
  await until(() => heldRoster(two).length === 1);
  await two.rests();
  assert.deepEqual(two.asked('SendInput'), []);
  assert.equal(two.sent.filter(([c]) => c === 'send_input').length, 0);
  await two.m.sayToLead(two.m.getState().agents.L, 'What is left?');
  const said = JSON.stringify(two.sent.filter(([c]) => c === 'send_input'));
  assert.match(said, /What is left\?.*\[observatory\] leads: none running/);
  assert.ok(!said.includes('your desk is on'), "a chat isn't sent the desk's rules");
  assert.deepEqual(heldRoster(two), []);
});

test("work the top lead passed on doesn't wake it; it's told with your next message", async () => {
  const app = await start({ leadId: 'S', agents: { S: shopLead }, state: { ...TOP, prefs: { topLead: TOP.prefs.topLead } } });
  app.m.saveCard('p', { lead: { ...app.m.allCards().p.lead, level: 4 } });
  app.says('PASS shop: fix the cart');
  await app.rests();
  await until(() => app.record().held.some((l) => l === '[observatory] passed to Lead shop'));
  assert.equal(app.sent.filter(([c, a]) => c === 'send_input' && a.session.Agent === 'L').length, 0);
});

test('a PR the app saw merged stays merged when gh is out of reach, and is forgotten once the checkout is on another branch', async () => {
  const seen = { w1: { kind: 'found', at: 1, branch: 'fix', pr: { number: 12, state: 'merged', headOid: HEAD } } };
  const after = async (branch) => {
    const app = await start({ worktrees: folder('w1', branch, '/r-wt/fix'), prs: seen, github: () => ({ kind: 'unavailable', reason: 'no network' }) });
    await app.m.refreshPrs(['w1']);
    return app.m.getState().prs.w1.kind;
  };
  assert.equal(await after('fix'), 'found');
  assert.equal(await after('next'), 'unavailable');
});

// ---- REMOVE ----

const folder = (id, branch, path) => ({ [id]: { id, project_id: 'p', path, branch, is_main: false } });
const clean = (head, over = {}) => ({ head, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, ahead: 0, baseAhead: 4, lastCommit: null, ...over });
const landed = (over = {}) => ({ head: HEAD, refusal: null, ...over });
const MOMENT = 'moment-2026-12-19t09-19-42-556z';

/** The lead REMOVEs `name`, with what the app knows and what GitHub says. */
async function remove(name, { wt = folder('w1', name, `/r-wt/${name}`), prs = {}, git = clean(HEAD), says = landed(), keep = null, agents = {}, during, checking, prefs } = {}) {
  let checks = 0;
  const app = await start({
    level: 3,
    worktrees: wt,
    prs,
    git: { w1: git },
    agents,
    ...(prefs ? { state: { prefs } } : {}),
    github: async (cmd) => {
      if (cmd === 'cleanup_check') {
        checks++;
        checking?.(app, checks);
        return { keep: typeof keep === 'function' ? keep(checks) : keep };
      }
      if (cmd !== 'gh_worktree_landed') return null;
      during?.(app);
      if (says instanceof Error) throw says;
      return says;
    },
  });
  app.says(`REMOVE ${name}: merged, clean, no thread left`);
  await app.rests();
  return { said: app.did(), removed: app.asked('DeleteWorktree').map((a) => a.id), looked: app.went('gh_worktree_landed').map((a) => a.path), checked: app.went('cleanup_check')[0], branch: app.went('delete_branch')[0] };
}

test("a worktree whose merged PR the app has forgotten, or never could know, is removed once GitHub says its commit landed", async () => {
  // As on 2026-12-19, minutes after the app restarted: no PR known.
  const gone = await remove(MOMENT);
  assert.deepEqual([gone.said, gone.removed, gone.looked], [[`[observatory] removed the worktree on ${MOMENT}`], ['w1'], [`/r-wt/${MOMENT}`]]);
  // git is held to the very commit GitHub was asked about, not the app's last look, and so is its branch.
  const moved = await remove('fix', { git: clean(PUSHED) });
  assert.deepEqual([moved.checked.head, moved.checked.merged, moved.checked.anyLocalFiles], [HEAD, true, false]);
  assert.deepEqual([moved.branch.branch, moved.branch.force, moved.branch.at], ['fix', true, HEAD]);
  // In main by the app's own count: the branch goes only if git agrees nothing is lost with it.
  const inMain = await remove('fix', { git: clean(HEAD, { baseAhead: 0 }) });
  assert.deepEqual([inMain.looked, inMain.removed, inMain.branch.force], [[], ['w1'], false]);
  // gh couldn't say at the last look.
  assert.equal((await remove(MOMENT, { prs: { w1: { kind: 'unavailable', reason: 'no network', at: 1 } } })).removed.length, 1);
  // On no branch, by its folder's name; on a branch no PR has; in main already.
  assert.equal((await remove('428', { wt: folder('w1', 'detached @ dbcebee', '/scratch/land/428') })).removed.length, 1);
  assert.equal((await remove('check/430')).removed.length, 1);
  assert.equal((await remove('old', {})).removed.length, 1);
});

test("work GitHub doesn't show landed stays, with the true reason", async () => {
  const no = async (o) => {
    const r = await remove('fix', o);
    assert.deepEqual(r.removed, []);
    return r.said[0].replace('[observatory] refused REMOVE fix: ', '');
  };
  // The reasons themselves are gh/landed.rs's.
  const open = 'its last commit (aaaaaaa) is in #447, which is still open';
  const says = landed({ refusal: open });
  assert.equal(await no({ says }), open);
  // A machine from before it decided.
  assert.match(await no({ says: { head: HEAD, known: true, inMain: true, prs: [] } }), /runs an older Observatory/);
  assert.equal(await no({ says: new Error('gh took too long to answer') }), "couldn't check whether its work has merged: gh took too long to answer");
  assert.equal(await no({ git: clean(HEAD, { unstaged: 1 }) }), 'fix has uncommitted changes');
  // Its PR merged, then more was committed: the PR alone isn't enough.
  const after = { w1: { kind: 'found', at: Date.now(), pr: { number: 12, state: 'merged', headOid: PUSHED, checks: 'passing', failing: [] } } };
  assert.equal(await no({ prs: after, says }), open);
});

test('a thread at work there, before GitHub is asked or by the time it answers, or changes git finds at the last, keep it', async () => {
  const thread = (status) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: null, status, status_changed_at: 1, archived: false, alive: true, unseen: false } });
  const busy = ['[observatory] refused REMOVE fix: a thread is still working in fix'];
  const before = await remove('fix', { agents: thread('running') });
  assert.deepEqual([before.said, before.removed, before.looked], [busy, [], []]);
  const meanwhile = await remove('fix', { agents: thread('finished'), during: (app) => app.put('a1', { status: 'running' }) });
  assert.deepEqual([meanwhile.said, meanwhile.removed], [busy, []]);
  // The checks are made again once the project's archive script has run.
  const late = await remove('fix', { agents: thread('finished'), checking: (app, n) => n === 2 && app.put('a1', { status: 'running' }) });
  assert.deepEqual([late.said, late.removed], [busy, []]);
  const committed = await remove('fix', { keep: (n) => (n === 2 ? 'it has new commits since it was checked' : null) });
  assert.deepEqual([committed.said, committed.removed], [['[observatory] refused REMOVE fix: it has new commits since it was checked'], []]);
  const dirty = await remove('fix', { keep: 'it has uncommitted changes' });
  assert.deepEqual([dirty.said, dirty.removed], [['[observatory] refused REMOVE fix: it has uncommitted changes'], []]);
});

// ---- a task's report, and Codex's finish ----

const task = (over = {}) => ({ leadId: 'L', projectId: 'p', batchId: 'b', taskId: 't', branch: 'fix', at: Date.now() - 900_000, told: true, reports: true, agentId: 'a1', ...over });
const withTask = (rec) => new Map([['observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 }, tasks: [rec] })]]);
const worker = (over = {}) => ({ a1: { id: 'a1', name: 'Fix', worktree_id: 'w1', kind: 'claude', session_id: 's1', status: 'running', status_changed_at: 50, archived: false, alive: true, unseen: false, recent_prompts: [], ...over } });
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
  await until(() => app.toLead().includes('lost: fix on fix'));
  assert.equal(app.toLead().split('lost: fix on fix').length - 1, 1);
});

test("a task on this Mac that vanishes is lost, whatever other machine is out of reach; one first missed before a restart waits for its own", async () => {
  const away = { hubs: { pc: { loaded: false, state: 'connecting' } } };
  const app = await start({ storage: withTask(task()), worktrees: FIX, state: away });
  await app.later(1_000);
  await app.later(31_000);
  assert.equal(app.m.leadActs().tasks[0].escalated, 'lost');
  const far = await start({ storage: withTask(task({ goneAt: Date.now() - 600_000 })), state: { ...away, machineOf: { p: 'pc' } } });
  await far.later(31_000);
  assert.equal(far.m.leadActs().tasks[0].escalated, undefined);
});

test("a task on a machine that isn't in yet isn't lost, and one really gone is once it is", async () => {
  const app = await start({ storage: withTask(task()), worktrees: FIX, state: { machineOf: { p: 'pc' }, hubs: { pc: { loaded: false, state: 'connecting' } } } });
  await app.later(31_000);
  await app.later(31_000);
  assert.equal(app.m.leadActs().tasks[0].escalated, undefined);
  app.m.setState({ hubs: { pc: { loaded: true, state: 'connected' } } });
  await settled();
  // Its time to show up starts now.
  assert.equal(app.m.leadActs().tasks[0].escalated, undefined);
  await app.later(31_000);
  assert.equal(app.m.leadActs().tasks[0].escalated, 'lost');
});

test('a DONE line that lands while the app restarts is still read', async () => {
  const entries = [{ n: 1, kind: 'claude', text: 'Pushing now.', at: 60 }];
  const turns = (cmd) => (cmd === 'thread_transcript' ? entries : null);
  const at = worker({ status: 'finished', status_changed_at: 70 });
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: at, turns });
  entries.push({ n: 2, kind: 'claude', text: 'DONE done: #441 ready', at: 70 });
  const again = await start({ storage: new Map(app.storage), worktrees: FIX, agents: at, turns });
  assert.equal(again.m.leadActs().tasks[0].report?.summary, '#441 ready');
});

test('a thread removed by the lead with its worktree is not lost', async () => {
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: worker({ status: 'finished', status_changed_at: 50 }), git: { w1: clean(HEAD) }, turns: () => [], github: (cmd) => (cmd === 'cleanup_check' ? { keep: null } : cmd === 'gh_worktree_landed' ? landed() : null) });
  app.says('REMOVE fix: merged');
  await app.rests();
  await until(() => app.did().length > 0);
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
  const again = await boot({ storage: new Map(app.storage), agent: { status: 'finished' }, state: { agents: {}, hubs: { pc: { loaded: false, state: 'connecting' } } } });
  await again.later(6_000);
  // Its machine comes in.
  again.m.setState({ agents: app.m.getState().agents, hubs: { pc: { loaded: true, state: 'connected' } } });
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

test("a Codex task's DONE is read after a long turn the app took for finished, and after a second turn nebula's clock never saw", async () => {
  let open = true;
  const entries = [{ n: 1, kind: 'claude', text: 'Still at it.', at: 60 }];
  const turns = (cmd) => (cmd === 'thread_turn' ? { number: 1, open, steps: [] } : entries);
  const app = await start({ storage: withTask(task()), worktrees: FIX, agents: worker({ kind: 'codex' }), turns });
  const done = () => app.m.leadActs().tasks[0].report?.summary;
  app.put('a1', { status: 'finished' });
  for (let i = 0; i < 8; i++) await app.later(16_000);
  open = false;
  entries.push({ n: 2, kind: 'claude', text: 'DONE done: first', at: 90 });
  await app.later(16_000);
  assert.equal(done(), 'first');
  // Nudged: at work and done again, its status_changed_at as before.
  app.put('a1', { status: 'running' });
  entries.push({ n: 3, kind: 'claude', text: 'DONE done: second', at: 95 });
  app.put('a1', { status: 'finished' });
  await settled();
  assert.equal(done(), 'second');
});

test('a thread cut off mid-work wakes its lead once, over a restart too; one on a machine out of reach does not', async () => {
  const cut = { worktrees: FIX, git: { w1: clean(HEAD, { baseAhead: 0 }) }, agents: worker({ status: 'disconnected', status_changed_at: Date.now() - 60_000, alive: false }) };
  // It's mid-turn, so the line waits in its queue.
  const told = (app) => app.toLead().split('stalled: Fix on fix (agent a1): cut off mid-work, nothing committed').length - 1;
  const app = await start(cut);
  await app.later(1);
  await app.later(10_000);
  assert.equal(app.storage.has('observatory.stallsTold'), false);
  await app.later(11_000);
  await until(() => told(app) === 1);
  await app.later(60_000);
  assert.equal(told(app), 1);
  const again = await start({ ...cut, storage: new Map(app.storage) });
  await again.later(1_000);
  await again.later(30_000);
  assert.doesNotMatch(again.toLead(), /stalled/);
  const far = await start({ ...cut, state: { machineOf: { a1: 'pc' }, hubs: { pc: { loaded: true, state: 'unreachable' } } } });
  await far.later(1_000);
  await far.later(60_000);
  assert.equal(far.storage.has('observatory.stallsTold'), false);
  // Back, and still cut off: told after its moment.
  far.m.setState({ hubs: { pc: { loaded: true, state: 'connected' } } });
  await settled();
  await far.later(21_000);
  await until(() => told(far) === 1);
});

test("on another machine the app removes no worktree on its own, though you and a lead still can", async () => {
  const app = await start({ worktrees: FIX, state: { machineOf: { w1: 'pc' } }, github: () => ({ keep: null }) });
  const { w1 } = app.m.getState().worktrees;
  const ask = { head: HEAD, merged: true, anyLocalFiles: false };
  assert.equal(await app.m.gitKeeps(w1, { ...ask, auto: true }), "it's on pc: only you or a lead removes worktrees there");
  assert.equal(await app.m.gitKeeps(w1, ask), null);
});

/** cleanup.rs's word on the folders it's given, as a machine from before it worked them out. */
const inside = ({ path, roots }) => ({ keep: roots.some((r) => path.startsWith(`${r}/`)) ? null : "it's outside the project's worktree folder" });

test("a worktree on pc is removed wherever the project's others are, on either machine", async () => {
  // As on 2026-12-21: the project is on the Mac and pc, and one thread on pc had just made a worktree in /tmp.
  const wt = (id, project_id, path, is_main = false) => ({ [id]: { id, project_id, path, branch: is_main ? 'main' : path.split('/').pop(), is_main } });
  const app = await start({
    worktrees: { ...wt('m1', 'mac', '/Users/me/code/nebula-desktop-worktrees/theirs'), ...wt('w0', 'p', '/r', true), ...wt('w1', 'p', '/r-worktrees/lead-loop'), ...wt('w2', 'p', '/tmp/obs-pixel-live'), ...wt('w3', 'p', '/r-worktrees/other') },
    git: { w1: clean(HEAD) },
    state: {
      projects: { mac: { id: 'mac', name: 'shop', repo_path: '/Users/me/code/nebula-desktop' }, p: { id: 'p', name: 'shop', repo_path: '/r' } },
      machineOf: { p: 'pc', L: 'pc', w0: 'pc', w1: 'pc', w2: 'pc', w3: 'pc' },
    },
    github: (cmd, args) => (cmd === 'cleanup_check' ? inside(args) : null),
  });
  const { w1 } = app.m.getState().worktrees;
  assert.equal(await app.m.gitKeeps(w1, { head: HEAD, merged: true, anyLocalFiles: false }), null);
});

const CUT = { worktrees: FIX, git: { w1: clean(HEAD) }, agents: worker({ status: 'disconnected', status_changed_at: Date.now() - 60_000, alive: false }) };
const stallLines = (app) => app.toLead().split('stalled: Fix on fix').length - 1;
/** Long enough for a stall to be news. */
const stalls = async (app) => {
  await app.later(1);
  await app.later(21_000);
};

test("a stall is told once though it can't be saved, and again later when it didn't go", async () => {
  const full = await start(CUT);
  globalThis.localStorage.setItem = () => {
    throw new Error('quota');
  };
  await stalls(full);
  await until(() => stallLines(full) === 1);
  await full.later(120_000);
  assert.equal(stallLines(full), 1);

  const app = await start(CUT);
  app.put('L', { status: 'finished' });
  app.refuse = (cmd) => cmd === 'send_input';
  await stalls(app);
  await until(() => app.went('send_input').length > 0);
  await settled();
  assert.equal(app.storage.has('observatory.stallsTold'), false);
  app.refuse = null;
  await app.later(61_000);
  await until(() => app.storage.has('observatory.stallsTold'));
});

test("the lead isn't woken for a thread cut off once its PR had merged everything, and is for one in pc's copy of the project", async () => {
  const pr = { kind: 'found', at: Date.now(), pr: { number: 12, state: 'merged', headOid: HEAD, checks: 'passing', failing: [] } };
  const done = await start({ ...CUT, prs: { w1: pr } });
  await stalls(done);
  assert.equal(done.storage.has('observatory.stallsTold'), false);
  const twin = await start({
    ...CUT,
    worktrees: { w1: { ...FIX.w1, project_id: 'q' } },
    state: { projects: { p: { id: 'p', name: 'shop', repo_path: '/r' }, q: { id: 'q', name: 'shop', repo_path: '/r' } }, machineOf: { q: 'pc', w1: 'pc', a1: 'pc' }, hubs: { pc: { loaded: true, state: 'connected' } } },
  });
  await stalls(twin);
  await until(() => twin.toLead().includes('cut off mid-work, 4 commits not in main, on pc'));
});

test("a drop of this Mac's own link starts a stall's moment over", async () => {
  const app = await start(CUT);
  await app.later(1);
  app.m.setState({ link: { state: 'disconnected', reason: 'x' } });
  await app.later(30_000);
  app.m.setState({ link: { state: 'connected' } });
  await settled();
  assert.equal(stallLines(app), 0);
  await app.later(21_000);
  await until(() => stallLines(app) === 1);
  // Another machine's connection, the same.
  const hub = (state) => ({ hubs: { pc: { loaded: true, state } } });
  const far = await start({ ...CUT, state: { machineOf: { a1: 'pc' }, ...hub('connected') } });
  await far.later(1);
  far.m.setState(hub('unreachable'));
  await far.later(30_000);
  far.m.setState(hub('connected'));
  await settled();
  assert.equal(stallLines(far), 0);
});

test("the desk lists a cut-off thread once, and still counts what its PR is", async () => {
  const pr = (over) => ({ w1: { kind: 'found', at: Date.now(), pr: { number: 12, state: 'open', headOid: HEAD, checks: 'passing', failing: [], failedChecks: [], review: null, conflicts: false, ...over } } });
  const desk = async (prs) => {
    const app = await start({ ...CUT, prs });
    const w = app.m.workOf(app.m.getState(), 'p', Date.now());
    return [w.rows.length, w.left.map((l) => l.why), w.facts.map((f) => f.text)];
  };
  assert.deepEqual(await desk(pr({})), [0, ['Cut off mid-work, #12 checks pass'], ['1 stalled', '1 ready to merge']]);
  assert.deepEqual(await desk(pr({ checks: 'failing' })), [0, ['Cut off mid-work, #12 checks failing'], ['1 stalled', '1 failing check']]);
});

test("Remove on a left-over worktree stops at git's word, before and after the archive script, and at a thread that went to work there", async () => {
  const merged = { w1: { kind: 'found', at: Date.now(), pr: { number: 12, state: 'merged', headOid: HEAD, checks: 'passing', failing: [] } } };
  const go = async (check, agents = {}) => {
    let n = 0;
    const app = await start({ worktrees: FIX, prs: merged, git: { w1: clean(HEAD) }, agents, github: (cmd) => (cmd === 'cleanup_check' ? { keep: check(++n, app) } : null) });
    const why = await app.m.removeLeft('w1').then(() => null, (e) => e.message);
    await settled();
    return [why, app.asked('DeleteWorktree').length, app.went('delete_branch').map((a) => [a.force, a.at])];
  };
  assert.deepEqual(await go(() => null), [null, 1, [[true, HEAD]]]);
  assert.deepEqual(await go(() => 'it has uncommitted changes'), ['It stays: it has uncommitted changes', 0, []]);
  assert.deepEqual(await go((n) => (n === 2 ? 'it has new commits since it was checked' : null)), ['it has new commits since it was checked', 0, []]);
  // A thread that never started, days ago, isn't at work.
  assert.deepEqual((await go(() => null, worker({ status: 'fresh', status_changed_at: 1 })))[1], 1);
  assert.deepEqual(await go((n, app) => (n === 2 && app.put('a1', { status: 'running' }), null), worker({ status: 'finished' })), ['a thread is working in it now', 0, []]);
});

test("a stall whose lead was replaced before the line went is told to the new one", async () => {
  const app = await start(CUT);
  app.put('L', { status: 'finished' });
  await app.later(1);
  // The line before it takes its time.
  let free;
  const slow = new Promise((r) => (free = r));
  const invoke = globalThis.leadAppInvoke;
  globalThis.leadAppInvoke = async (cmd, a) => (cmd === 'thread_turn' ? slow.then(() => null) : invoke(cmd, a));
  app.m.setState((s) => ({ agents: { ...s.agents, a2: { ...s.agents.a1, id: 'a2', kind: 'codex', status: 'running' } } }));
  app.put('a2', { status: 'finished' });
  await settled();
  await app.later(21_000);
  const { L } = app.m.getState().agents;
  app.m.setState((s) => ({ agents: { ...s.agents, L: { ...L, archived: true }, N: { ...L, id: 'N', status: 'running' } } }));
  app.m.saveCard('p', { lead: { agentId: 'N', model: 'x', notes: '', level: 4, startedAt: 2 } });
  free();
  await settled();
  await app.later(1_000);
  await until(() => (app.m.getState().queue.N ?? []).some((q) => q.text.includes('stalled: Fix on fix')));
  assert.doesNotMatch(app.toLead(), /stalled/);
});

test("a stall told before a restart isn't told again because its machine came in late", async () => {
  const both = { ...CUT.agents, b1: { ...CUT.agents.a1, id: 'b1', name: 'Other' } };
  const pc = (loaded) => ({ machineOf: { b1: 'pc' }, hubs: { pc: { loaded, state: loaded ? 'connected' : 'connecting' } } });
  const told = new Map([['observatory.stallsTold', JSON.stringify({ b1: CUT.agents.a1.status_changed_at })]]);
  const app = await start({ ...CUT, storage: told, state: pc(false) });
  await stalls(app);
  await until(() => stallLines(app) === 1);
  app.m.setState({ agents: { ...app.m.getState().agents, b1: both.b1 }, ...pc(true) });
  await settled();
  await app.later(21_000);
  await app.later(21_000);
  assert.doesNotMatch(app.toLead(), /stalled: Other/);
});

test('a lead that can\'t be reached is tried less and less often', async () => {
  const app = await start(CUT);
  app.put('L', { status: 'finished' });
  app.refuse = (cmd) => cmd === 'send_input';
  await stalls(app);
  for (let i = 0; i < 25; i++) await app.later(60_000);
  // At once, then 1, 5 and 15 minutes on.
  assert.equal(app.went('send_input').length, 4);
  // Replaced meanwhile: the new lead doesn't wait for the old one's next try.
  app.refuse = null;
  const { L } = app.m.getState().agents;
  app.m.setState((x) => ({ agents: { ...x.agents, L: { ...L, archived: true }, N: { ...L, id: 'N', status: 'running' } } }));
  app.m.saveCard('p', { lead: { agentId: 'N', model: 'x', notes: '', level: 4, startedAt: 2 } });
  await app.later(1_000);
  await until(() => (app.m.getState().queue.N ?? []).some((q) => q.text.includes('stalled: Fix on fix')));
});

test('a thread cut off again while its first stall is being sent is a stall of its own', async () => {
  const app = await start(CUT);
  app.put('L', { status: 'finished' });
  await app.later(1);
  let free;
  const invoke = globalThis.leadAppInvoke;
  globalThis.leadAppInvoke = async (cmd, a) => (cmd === 'send_input' ? new Promise((r) => (free ??= r)) : invoke(cmd, a));
  await app.later(21_000);
  await until(() => free);
  app.put('a1', { status_changed_at: CUT.agents.a1.status_changed_at + 5_000 });
  free();
  globalThis.leadAppInvoke = invoke;
  await until(() => app.storage.has('observatory.stallsTold'));
  assert.equal(JSON.parse(app.storage.get('observatory.stallsTold')).a1, CUT.agents.a1.status_changed_at);
});

test("a top lead started before pc answers hears of pc's leads once it does", async () => {
  // It comes up as `L`, whose record is the one the harness shows.
  const app = await start({ leadId: 'S', acted: false, daemon: (what) => (what === 'CreateAgent' ? { Agent: 'L' } : null), state: { ...TOP, prefs: { ...TOP.prefs, topLead: undefined }, hubs: { pc: { state: 'connecting', loaded: false } } } });
  await app.m.startTopLead({ path: '/r', model: 'x', notes: '' });
  await app.later(60_000);
  assert.deepEqual(heldRoster(app), []);
  app.m.setState((s) => ({ agents: { ...s.agents, S: shopLead }, hubs: { pc: { state: 'connected', loaded: true } } }));
  await app.later(60_000);
  await until(() => heldRoster(app).length === 1);
  assert.deepEqual(heldRoster(app), ['[observatory] leads: Lead shop (/r)']);
});

test("a lead started here is heard of while pc is out of reach, and pc's aren't said to have gone", async () => {
  const one = await start({ leadId: 'S', agents: { S: shopLead }, state: { ...TOP, hubs: { pc: { state: 'connected', loaded: true } } } });
  await until(() => one.record().roster?.includes('Lead shop'));
  one.dies();
  one.record().roster = '[observatory] leads: Lead api (/code/api)';
  const two = await start({ leadId: 'S', agents: { S: shopLead }, records: one.records, state: { ...TOP, hubs: { pc: { state: 'connecting', loaded: false } } } });
  await two.later(60_000);
  await until(() => heldRoster(two).length === 1);
  assert.deepEqual(heldRoster(two), ['[observatory] leads: Lead api (/code/api), Lead shop (/r)']);
});
