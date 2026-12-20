import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { parseActions, reportLine, runActions } = await import('../src/nebula/leadActions.ts');
const { askRefusal, foldRepoPr, mergeByNumber } = await import('../src/nebula/leadMerge.ts');

const { eventText } = await import('../src/nebula/projectChat.ts');

const HEAD = 'a'.repeat(40);
const PUSHED = 'b'.repeat(40);
const check = (name, conclusion = 'SUCCESS') => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion });

/** GitHub's answer for #428 of acme/shop, open, green and clean, as gh/lead.rs passes it on. */
function answer(pr = {}, commit = {}, repo = {}) {
  return {
    nameWithOwner: 'acme/shop',
    pullRequest: {
      number: 428,
      url: 'https://github.com/acme/shop/pull/428',
      state: 'OPEN',
      isDraft: false,
      isCrossRepository: false,
      headRepository: { nameWithOwner: 'acme/shop' },
      headRefOid: HEAD,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      isMergeQueueEnabled: false,
      commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: [check('build'), check('test')] } }, ...commit } }] },
      ...pr,
    },
    ...repo,
  };
}

/** A fake GitHub: answers each look in turn (the last one again and again),
 *  and merges only while its head is the one asked for, as --match-head-commit does. */
function github(...looks) {
  const merged = [];
  const gh = {
    merged,
    looked: 0,
    head: undefined,
    look: async () => {
      const a = merged.length ? answer({ state: 'MERGED' }) : looks[Math.min(gh.looked, looks.length - 1)];
      gh.looked++;
      if (a instanceof Error) throw a;
      return foldRepoPr(a);
    },
    merge: async (n, head) => {
      if (gh.head && gh.head !== head) throw new Error('Head branch was modified. Review and try the merge again.');
      merged.push([n, head]);
    },
    wait: async () => {},
    may: async () => null,
  };
  return gh;
}

const ctx = (over = {}) => ({ level: 4, top: false, leadId: 'lead1', projectId: 'p1', running: 0, maxTasks: 2, hold: null, branches: new Set(), threads: {}, nudges: () => 0, asked: () => false, worktrees: {}, ...over });

/** The lead's reply carried out against `gh`; what it's told, and what merged. */
async function carry(text, gh, over) {
  const run = await runActions(parseActions(text), {
    context: () => ctx(over),
    start: () => ({ why: null }),
    nudge: async () => {},
    name: (id) => id,
    archive: () => {},
    landed: async () => assert.fail('nothing to remove'),
    remove: async () => {},
    merge: (n) => mergeByNumber(n, gh),
    still: async () => null,
    askable: async (n) => askRefusal(await gh.look(n), n),
  });
  return { said: run.reports.map(reportLine), asks: run.asks };
}
const MERGE = 'MERGE #428: checks pass';

test('a PR no worktree has the branch of merges at the commit GitHub showed green', async () => {
  const gh = github(answer());
  assert.deepEqual((await carry(MERGE, gh)).said, ['[observatory] merged #428']);
  assert.deepEqual(gh.merged, [[428, HEAD]]);
});

test('every PR that must not merge is refused with its reason, and nothing merges', async () => {
  const rollup = (state, ...nodes) => ({ statusCheckRollup: { state, contexts: { nodes } } });
  const cases = [
    ['no such PR', answer({}, {}, { pullRequest: null }), 'no open PR #428 in this project'],
    ['merged', answer({ state: 'MERGED' }), '#428 is already merged'],
    ['closed', answer({ state: 'CLOSED' }), '#428 is closed'],
    ['draft', answer({ isDraft: true }), '#428 is a draft'],
    ['a fork', answer({ isCrossRepository: true, headRepository: { nameWithOwner: 'stranger/shop' } }), "#428 comes from a fork, so it's the user's to merge"],
    ['a fork GitHub names only by its repo', answer({ headRepository: { nameWithOwner: 'stranger/shop' } }), "#428 comes from a fork, so it's the user's to merge"],
    ['a deleted head repo', answer({ headRepository: null }), "#428 comes from a fork, so it's the user's to merge"],
    ["another repo's", answer({ url: 'https://github.com/acme/other/pull/428' }), "#428 isn't in this project's repo, acme/shop"],
    ['conflicts', answer({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }), "#428 conflicts with its base branch"],
    ['failing', answer({}, rollup('FAILURE', check('build'), check('test', 'FAILURE'))), "#428's checks haven't all passed: test failed"],
    ['still running', answer({}, rollup('PENDING', check('build'), check('test', null))), "#428's checks haven't all passed: some are still running"],
    ['green list, but GitHub says otherwise', answer({}, rollup('FAILURE', check('build'))), "#428's checks haven't all passed"],
    ['only skipped checks', answer({}, rollup('SUCCESS', check('build', 'SKIPPED'))), "#428's checks were all skipped, so nothing has checked it"],
    ['no checks', answer({}, { statusCheckRollup: null }), '#428 has no checks on its latest commit'],
    ['checks of an older commit', answer({}, { oid: PUSHED }), '#428 was just pushed to; try again once its new commit has been checked'],
    ['blocked', answer({ mergeStateStatus: 'BLOCKED' }), "GitHub won't merge #428 yet: its base branch's rules aren't met (a review, say)"],
    ['behind', answer({ mergeStateStatus: 'BEHIND' }), 'GitHub wants #428 brought up to date with its base branch first'],
    ['unstable', answer({ mergeStateStatus: 'UNSTABLE' }), "#428's checks haven't all passed"],
    ['a merge queue', answer({ isMergeQueueEnabled: true }), "#428's base branch merges through a queue, so it's the user's to merge"],
    ['no head', answer({ headRefOid: '' }, { oid: '' }), "GitHub didn't say which commit #428 is at"],
  ];
  for (const [what, a, reason] of cases) {
    const gh = github(a);
    assert.deepEqual((await carry(MERGE, gh)).said, [`[observatory] refused MERGE #428: ${reason}`], what);
    assert.deepEqual(gh.merged, [], what);
  }
});

test('a push between the look and the merge stops it', async () => {
  const gh = github(answer());
  gh.head = PUSHED;
  assert.deepEqual((await carry(MERGE, gh)).said, ['[observatory] refused MERGE #428: Head branch was modified. Review and try the merge again.']);
  assert.deepEqual(gh.merged, []);
});

test("while GitHub is still working out whether it merges cleanly it's asked again, and refused if it never says", async () => {
  const unknown = answer({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' });
  const late = github(unknown, unknown, answer());
  assert.deepEqual((await carry(MERGE, late)).said, ['[observatory] merged #428']);
  const never = github(unknown);
  assert.deepEqual((await carry(MERGE, never)).said, ["[observatory] refused MERGE #428: GitHub hasn't worked out whether #428 merges cleanly; try again in a minute"]);
  assert.deepEqual(never.merged, []);
});

test("a PR GitHub can't be asked about is refused with why, and a merge that didn't land isn't called merged", async () => {
  assert.deepEqual((await carry(MERGE, github(new Error("The GitHub CLI (gh) isn't installed")))).said, ["[observatory] refused MERGE #428: The GitHub CLI (gh) isn't installed"]);
  const gh = github(answer());
  gh.merge = async () => {};
  assert.deepEqual((await carry(MERGE, gh)).said, ["[observatory] refused MERGE #428: GitHub took the merge of #428 but still shows it open; check it before trying again"]);
});

test('below Merge and release, MERGE is refused without asking GitHub; the top lead too', async () => {
  for (const over of [{ level: 3 }, { top: true }]) {
    const gh = github(answer());
    assert.match((await carry(MERGE, gh, over)).said[0], /^\[observatory\] refused MERGE #428: /);
    assert.deepEqual([gh.looked, gh.merged], [0, []]);
  }
});

test('ASK merge reaches the user for a PR only GitHub has, checks or not, and is refused for a closed one', async () => {
  const ok = await carry('ASK merge #428: you asked for it', github(answer({ mergeStateStatus: 'UNSTABLE' }, { statusCheckRollup: null })), { level: 3 });
  assert.deepEqual([ok.said, ok.asks.map((a) => a.pr)], [[], [428]]);
  const gone = await carry('ASK merge #428: green', github(answer({ state: 'CLOSED' })), { level: 3 });
  assert.deepEqual([gone.said, gone.asks], [['[observatory] refused ASK merge #428: #428 is closed'], []]);
});

test('a merge of a PR labelled hold goes through, and says it was held', async () => {
  const held = { labels: { nodes: [{ name: 'bug' }, { name: 'Hold' }] } };
  const gh = github(answer(held));
  assert.deepEqual((await carry(MERGE, gh)).said, ['[observatory] merged #428, which was labelled hold']);
  assert.equal(gh.merged.length, 1);
  assert.deepEqual((await carry(MERGE, github(answer({ labels: { nodes: [{ name: 'holding' }] } })))).said, ['[observatory] merged #428']);
  assert.equal(eventText('[observatory] merged #428, which was labelled hold'), 'Merged #428, which was labelled hold');
});
