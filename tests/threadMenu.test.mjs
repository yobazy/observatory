import test from 'node:test';
import assert from 'node:assert/strict';
import { nothingToReview, threadMenuItems, threadRowAct } from '../src/nebula/threadMenu.ts';

const base = {
  archived: false,
  cloud: false,
  active: false,
  flagged: false,
  pinned: false,
  otherPins: false,
  checkout: { branch: 'cart-sync', main: false, machine: null, running: false, note: undefined, clean: false },
  web: false,
  apart: { tab: false, window: false },
  elsewhere: false,
  hasIssue: false,
  priority: null,
  care: 'Default (Standard)',
};

/** The menu as lines, each item with the act picking it runs: a rule as
 *  "---", a submenu's items indented under it, [keys], ✓ ticked, ! destructive. */
function lines(facts) {
  let ran = null;
  const walk = (items, indent) =>
    items.flatMap((it) => {
      ran = null;
      it.run();
      const what = it.sub ? (ran === null ? '' : ' <ran something>') : ` <${ran}>`;
      const marks = `${it.checked ? ' ✓' : ''}${it.keys ? ` [${it.keys}]` : ''}${it.destructive ? ' !' : ''}${it.disabled ? ` (${it.disabled})` : ''}`;
      return [...(it.separated ? [`${indent}---`] : []), `${indent}${it.label}${marks}${what}`, ...(it.sub ? walk(it.sub, `${indent}  `) : [])];
    });
  return walk(threadMenuItems({ ...base, ...facts }, (act) => (ran = act)), '');
}

test('a thread on a branch of its own: say more, mark it, change it, the clusters, then put it away, Delete last and apart', () => {
  assert.deepEqual(lines({}), [
    'Send a prompt… <prompt>',
    'Review changes <review>',
    '---',
    'Mark active [A] <active>',
    'Flag for follow-up [F] <flag>',
    'Pin to top <pin>',
    '---',
    'Rename… <rename>',
    'Duplicate… <duplicate>',
    'Move to project… <move>',
    '---',
    'Label',
    '  Color… <color>',
    '  Tags… <tags>',
    '  ---',
    '  No priority ✓ <priority:none>',
    '  Urgent priority [P] <priority:urgent>',
    '  High priority <priority:high>',
    '  Low priority <priority:low>',
    'Agent',
    '  Restart <restart>',
    '  Continue in another agent… <continue>',
    '  ---',
    '  Care: Default (Standard)… <care>',
    'Branch',
    '  Start run <run>',
    '  Open worktree <openWorktree>',
    '  Branch note… <note>',
    '  ---',
    '  Delete worktree… ! <deleteWorktree>',
    'Copy',
    '  Name <copyName>',
    '  Branch name <copyBranch>',
    '  Worktree path <copyPath>',
    '---',
    'Archive <archive>',
    '---',
    'Delete… ! <delete>',
  ]);
});

test('marks it already has read as what picking them undoes, and its priority is the one ticked', () => {
  const m = lines({ active: true, flagged: true, pinned: true, otherPins: true, priority: 'high' });
  assert.deepEqual(m.slice(3, 7), ['Clear active mark [A] <active>', 'Clear flag [F] <flag>', 'Unpin <pin>', 'Unpin all on cart-sync <unpinAll>']);
  assert.deepEqual(m.slice(m.indexOf('  No priority <priority:none>'), m.indexOf('Agent')), [
    '  No priority <priority:none>',
    '  Urgent priority <priority:urgent>',
    '  High priority ✓ <priority:high>',
    '  Low priority [P] <priority:low>',
  ]);
});

test('with nothing changed on its branch, Review changes stays in its place but says there is none', () => {
  const m = lines({ checkout: { ...base.checkout, clean: true } });
  assert.deepEqual(m.slice(0, 3), ['Send a prompt… <prompt>', 'Review changes (none) <review>', '---']);
});

test("the project's own folder can't be deleted from a thread, a running command offers to stop, and a note it has is edited", () => {
  const m = lines({ checkout: { ...base.checkout, main: true, running: true, note: 'waiting on design' } });
  assert.deepEqual(m.slice(m.indexOf('Branch'), m.indexOf('Copy')), ['Branch', '  Stop run <run>', '  Open worktree <openWorktree>', '  Edit branch note… <note>']);
});

test('a worktree on another machine, or seen from a browser, has no folder to open here', () => {
  const branch = (m) => m.slice(m.indexOf('Branch'), m.indexOf('Copy'));
  const rest = ['Branch', '  Start run <run>', '  Branch note… <note>', '  ---', '  Delete worktree… ! <deleteWorktree>'];
  assert.deepEqual(branch(lines({ checkout: { ...base.checkout, machine: 'pc' } })), rest);
  assert.deepEqual(branch(lines({ web: true })), rest);
});

test('in the browser a thread has a link to copy', () => {
  const m = lines({ web: true });
  assert.deepEqual(m.slice(m.indexOf('Copy')), [
    'Copy',
    '  Name <copyName>',
    '  Branch name <copyBranch>',
    '  Worktree path <copyPath>',
    '  Link <copyLink>',
    '---',
    'Archive <archive>',
    '---',
    'Delete… ! <delete>',
  ]);
});

test('a thread whose checkout is not known has no Review and no Branch submenu, keeps its issue, and copies its name in one pick', () => {
  const m = lines({ checkout: null, hasIssue: true });
  assert.deepEqual(m.slice(0, 2), ['Send a prompt… <prompt>', '---']);
  assert.deepEqual(m.slice(m.indexOf('  Care: Default (Standard)… <care>') + 1), ['Open issue <issue>', 'Copy name <copyName>', '---', 'Archive <archive>', '---', 'Delete… ! <delete>']);
});

test('an archived thread gets only what still applies: bring it back, copy it, flag, tag, delete', () => {
  assert.deepEqual(lines({ archived: true, active: true, pinned: true }), [
    'Unarchive <unarchive>',
    'Duplicate… <duplicate>',
    '---',
    'Flag for follow-up [F] <flag>',
    'Tags… <tags>',
    '---',
    'Copy',
    '  Name <copyName>',
    '  Branch name <copyBranch>',
    '  Worktree path <copyPath>',
    '---',
    'Delete… ! <delete>',
  ]);
});

test('a cloud session opens in the browser, keeps its branch note and care, and has no restart, move or worktree items', () => {
  assert.deepEqual(lines({ cloud: true, web: true }), [
    'Open in browser <browser>',
    'Send a message… <cloudSend>',
    '---',
    'Mark active [A] <active>',
    'Flag for follow-up [F] <flag>',
    'Pin to top <pin>',
    '---',
    'Rename… <rename>',
    'Duplicate… <duplicate>',
    'Branch note… <note>',
    '---',
    'Label',
    '  Color… <color>',
    '  Tags… <tags>',
    '  ---',
    '  No priority ✓ <priority:none>',
    '  Urgent priority [P] <priority:urgent>',
    '  High priority <priority:high>',
    '  Low priority <priority:low>',
    'Care: Default (Standard)… <care>',
    'Copy',
    '  Name <copyName>',
    '  Branch name <copyBranch>',
    '  Worktree path <copyPath>',
    '---',
    'Archive <archive>',
    '---',
    'Delete… ! <delete>',
  ]);
});

test('there is nothing to review only when git was read, no file changed and the branch has no commits of its own', () => {
  const git = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0, baseAhead: 0 };
  assert.equal(nothingToReview(git, false), true);
  assert.equal(nothingToReview({ ...git, untracked: 1 }, false), false);
  assert.equal(nothingToReview({ ...git, baseAhead: 2 }, false), false);
  assert.equal(nothingToReview({ ...git, baseAhead: null }, false), false, 'not known yet: still offered');
  assert.equal(nothingToReview({ ...git, baseAhead: null }, true), true, "the project's own folder has no base to be ahead of");
  assert.equal(nothingToReview(undefined, false), false);
  assert.equal(nothingToReview({ error: 'not a git repository' }, false), false);
});

test("P is shown beside the priority it steps to: from low that's none, and from none it's urgent", () => {
  const withP = (priority) => lines({ priority }).filter((l) => l.includes('[P]'));
  assert.deepEqual(withP(null), ['  Urgent priority [P] <priority:urgent>']);
  assert.deepEqual(withP('urgent'), ['  High priority [P] <priority:high>']);
  assert.deepEqual(withP('low'), ['  No priority [P] <priority:none>']);
  assert.deepEqual(lines({ archived: true, priority: 'high' }).filter((l) => l.includes('[P]')), [], 'an archived thread has no priority to step');
});

const row = {};
const press = (key, more = {}) => ({ key, target: row, currentTarget: row, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...more });

test("a row's keys: F flags, A marks active, P steps the priority, and no other key is the row's", () => {
  assert.equal(threadRowAct(press('f'), false), 'flag');
  assert.equal(threadRowAct(press('a'), false), 'active');
  assert.equal(threadRowAct(press('p'), false), 'priority');
  assert.equal(threadRowAct(press('r'), false), null);
  assert.equal(threadRowAct(press('Enter'), false), null);
  assert.equal(threadRowAct(press('A'), false), null, 'with Shift it is another key');
});

test('an archived thread can still be flagged, but not marked active or given a priority', () => {
  assert.equal(threadRowAct(press('f'), true), 'flag');
  assert.equal(threadRowAct(press('a'), true), null);
  assert.equal(threadRowAct(press('p'), true), null);
});

test("a key held down, one with ⌘, ⌃ or ⌥, or one typed into something inside the row isn't the row's", () => {
  assert.equal(threadRowAct(press('a', { repeat: true }), false), null);
  assert.equal(threadRowAct(press('a', { metaKey: true }), false), null, '⌘A is Select all');
  assert.equal(threadRowAct(press('f', { ctrlKey: true }), false), null);
  assert.equal(threadRowAct(press('p', { altKey: true }), false), null);
  assert.equal(threadRowAct(press('a', { target: {} }), false), null, "a rename box inside the row gets its own a's");
});

test('opening it apart comes first, where it can', () => {
  assert.deepEqual(lines({ apart: { tab: true, window: true } }).slice(0, 4), [
    'Open in new tab [⌥ click] <tab>',
    'Open in new window <window>',
    '---',
    'Send a prompt… <prompt>',
  ]);
  assert.equal(lines({ apart: { tab: true, window: false } })[1], '---');
});

test('a thread listed away from its project can be shown in its place there; an archived one has none', () => {
  const m = lines({ elsewhere: true, apart: { tab: true, window: true } });
  assert.deepEqual(m.slice(0, 5), ['Open in new tab [⌥ click] <tab>', 'Open in new window <window>', 'Show in the list <show>', '---', 'Send a prompt… <prompt>']);
  assert.equal(lines({ elsewhere: true, cloud: true })[0], 'Show in the list <show>');
  assert.ok(!lines({ elsewhere: true, archived: true }).some((l) => l.includes('<show>')));
});

test("a thread's workspace is with what changes it, named when it's in one, and left out where its project has none", () => {
  const row = (workspace, over = {}) => lines({ workspace, ...over }).filter((l) => l.includes('<workspace>'));
  assert.deepEqual(row(null), ['Add to a workspace… <workspace>']);
  assert.deepEqual(row('Checkout'), ['Workspace: Checkout… <workspace>']);
  assert.deepEqual(row(null, { cloud: true, checkout: null }), ['Add to a workspace… <workspace>']);
  assert.deepEqual(row(undefined), []);
  const all = lines({ workspace: null });
  assert.equal(all[all.indexOf('Add to a workspace… <workspace>') - 1], 'Duplicate… <duplicate>');
});
