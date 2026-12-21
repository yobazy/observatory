import test from 'node:test';
import assert from 'node:assert/strict';
import { threadMenuItems } from '../src/nebula/threadMenu.ts';

const base = {
  archived: false,
  cloud: false,
  active: false,
  flagged: false,
  pinned: false,
  otherPins: false,
  checkout: { branch: 'cart-sync', main: false, machine: null, running: false, hasNote: false },
  web: false,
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

test('a thread on a branch of its own: go to it, mark it, change it, unstick it, the clusters, then put it away, Delete last and apart', () => {
  assert.deepEqual(lines({}), [
    'Open <open>',
    'Send a prompt… <prompt>',
    'Review changes <review>',
    '---',
    'Mark active [A] <active>',
    'Flag for follow-up [F] <flag>',
    'Pin to top <pin>',
    '---',
    'Rename… <rename>',
    'Duplicate <duplicate>',
    'Move to project… <move>',
    '---',
    'Restart <restart>',
    'Continue with another agent… <continue>',
    '---',
    'Label',
    '  Color… <color>',
    '  Tags… <tags>',
    '  ---',
    '  No priority ✓ <priority:none>',
    '  Urgent priority <priority:urgent>',
    '  High priority <priority:high>',
    '  Low priority <priority:low>',
    '  ---',
    '  Care: Default (Standard)… <care>',
    'Branch',
    '  Start run <run>',
    '  Open worktree <openWorktree>',
    '  Add branch note… <note>',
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
  assert.deepEqual(m.slice(4, 8), ['Clear active mark [A] <active>', 'Clear flag [F] <flag>', 'Unpin <pin>', 'Unpin all on cart-sync <unpinAll>']);
  assert.deepEqual(m.slice(m.indexOf('  No priority <priority:none>'), m.indexOf('  Care: Default (Standard)… <care>') - 1), [
    '  No priority <priority:none>',
    '  Urgent priority <priority:urgent>',
    '  High priority ✓ <priority:high>',
    '  Low priority <priority:low>',
  ]);
});

test("the project's own folder can't be deleted from a thread, and a running command offers to stop", () => {
  const m = lines({ checkout: { ...base.checkout, main: true, running: true, hasNote: true } });
  assert.deepEqual(m.slice(m.indexOf('Branch'), m.indexOf('Copy')), ['Branch', '  Stop run <run>', '  Open worktree <openWorktree>', '  Edit branch note… <note>']);
});

test('a worktree on another machine stays listed but says why it will not open', () => {
  const m = lines({ checkout: { ...base.checkout, machine: 'pc' } });
  assert.equal(m.includes('  Open worktree (on pc) <openWorktree>'), true);
});

test('in the browser there is no folder to open, and a thread has a link to copy', () => {
  const m = lines({ web: true });
  assert.equal(m.some((l) => l.includes('Open worktree')), false);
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

test('a thread whose checkout is not known has no Review and no Branch submenu, and keeps its issue', () => {
  const m = lines({ checkout: null, hasIssue: true });
  assert.deepEqual(m.slice(0, 3), ['Open <open>', 'Send a prompt… <prompt>', '---']);
  assert.deepEqual(m.slice(m.indexOf('  Care: Default (Standard)… <care>') + 1), [
    'Open issue <issue>',
    'Copy',
    '  Name <copyName>',
    '---',
    'Archive <archive>',
    '---',
    'Delete… ! <delete>',
  ]);
});

test('an archived thread gets only what still applies: bring it back, copy it, flag, tag, delete', () => {
  assert.deepEqual(lines({ archived: true, active: true, pinned: true }), [
    'Unarchive <unarchive>',
    'Duplicate <duplicate>',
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

test('a cloud session opens in the browser, keeps its branch note, and has no restart, move or worktree items', () => {
  assert.deepEqual(lines({ cloud: true, web: true }), [
    'Open in browser <browser>',
    'Send a message… <cloudSend>',
    '---',
    'Mark active [A] <active>',
    'Flag for follow-up [F] <flag>',
    'Pin to top <pin>',
    '---',
    'Rename… <rename>',
    'Duplicate <duplicate>',
    '---',
    'Label',
    '  Color… <color>',
    '  Tags… <tags>',
    '  ---',
    '  No priority ✓ <priority:none>',
    '  Urgent priority <priority:urgent>',
    '  High priority <priority:high>',
    '  Low priority <priority:low>',
    '  ---',
    '  Care: Default (Standard)… <care>',
    'Add branch note… <note>',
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
