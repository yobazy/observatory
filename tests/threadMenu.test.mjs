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

/** The menu as lines: a rule as "---", a submenu's items indented under it. */
function lines(items, indent = '') {
  return items.flatMap((it) => [
    ...(it.separated ? [`${indent}---`] : []),
    `${indent}${it.label}${it.keys ? ` [${it.keys}]` : ''}${it.destructive ? ' !' : ''}${it.disabled ? ` (${it.disabled})` : ''}`,
    ...(it.sub ? lines(it.sub, `${indent}  `) : []),
  ]);
}
const menu = (facts) => lines(threadMenuItems({ ...base, ...facts }, () => {}));

test('a thread on a branch of its own: go to it, mark it, change it, the clusters, then put it away, Delete last and apart', () => {
  assert.deepEqual(menu({}), [
    'Open',
    'Send a prompt…',
    'Review changes',
    '---',
    'Mark active [A]',
    'Flag for follow-up [F]',
    'Pin to top',
    '---',
    'Rename…',
    'Duplicate',
    'Move to project…',
    '---',
    'Label',
    '  Color…',
    '  Tags…',
    '  Priority…',
    '  ---',
    '  Care: Default (Standard)…',
    'Session',
    '  Restart',
    '  Continue with another agent…',
    'Branch',
    '  Run',
    '  Open folder',
    '  Add note…',
    '  ---',
    '  Delete worktree… !',
    'Copy',
    '  Name',
    '  Branch name',
    '  Folder path',
    '---',
    'Archive',
    '---',
    'Delete… !',
  ]);
});

test('marks it already has read as what picking them undoes', () => {
  const m = menu({ active: true, flagged: true, pinned: true, otherPins: true, priority: 'High' });
  assert.deepEqual(m.slice(4, 8), ['Clear active mark [A]', 'Clear flag [F]', 'Unpin', 'Unpin all on cart-sync']);
  assert.equal(m.includes('  Priority: High…'), true);
});

test("the project's own folder can't be deleted from a thread, and a running command offers to stop", () => {
  const m = menu({ checkout: { ...base.checkout, main: true, running: true, hasNote: true } });
  assert.deepEqual(m.slice(m.indexOf('Branch'), m.indexOf('Copy')), ['Branch', '  Stop run', '  Open folder', '  Edit note…']);
});

test('a folder on another machine stays listed but says why it will not open', () => {
  const m = menu({ checkout: { ...base.checkout, machine: 'pc' } });
  assert.equal(m.includes('  Open folder (on pc)'), true);
});

test('in the browser there is no folder to open, and a thread has a link to copy', () => {
  const m = menu({ web: true });
  assert.equal(m.some((l) => l.includes('Open folder')), false);
  assert.deepEqual(m.slice(m.indexOf('Copy')), ['Copy', '  Name', '  Branch name', '  Folder path', '  Link', '---', 'Archive', '---', 'Delete… !']);
});

test('a thread whose checkout is not known has no Review and no Branch submenu', () => {
  assert.deepEqual(menu({ checkout: null, hasIssue: true }), [
    'Open',
    'Send a prompt…',
    '---',
    'Mark active [A]',
    'Flag for follow-up [F]',
    'Pin to top',
    '---',
    'Rename…',
    'Duplicate',
    'Move to project…',
    '---',
    'Label',
    '  Color…',
    '  Tags…',
    '  Priority…',
    '  ---',
    '  Care: Default (Standard)…',
    'Session',
    '  Restart',
    '  Continue with another agent…',
    'Open issue',
    'Copy',
    '  Name',
    '---',
    'Archive',
    '---',
    'Delete… !',
  ]);
});

test('an archived thread gets only what still applies: bring it back, copy it, flag, tag, delete', () => {
  assert.deepEqual(menu({ archived: true, active: true, pinned: true }), [
    'Unarchive',
    'Duplicate',
    '---',
    'Flag for follow-up [F]',
    'Tags…',
    '---',
    'Copy',
    '  Name',
    '  Branch name',
    '  Folder path',
    '---',
    'Delete… !',
  ]);
});

test('a cloud session opens in the browser and has no session, branch or move items', () => {
  assert.deepEqual(menu({ cloud: true, checkout: null, web: true }), [
    'Open in browser',
    'Send a message…',
    '---',
    'Mark active [A]',
    'Flag for follow-up [F]',
    'Pin to top',
    '---',
    'Rename…',
    'Duplicate',
    '---',
    'Label',
    '  Color…',
    '  Tags…',
    '  Priority…',
    '  ---',
    '  Care: Default (Standard)…',
    'Copy',
    '  Name',
    '---',
    'Archive',
    '---',
    'Delete… !',
  ]);
});

test('picking an item runs its own act, in a submenu too, and a submenu itself runs nothing', () => {
  const ran = [];
  const items = threadMenuItems(base, (act) => ran.push(act));
  const at = (label) => items.find((i) => i.label === label);
  at('Archive').run();
  at('Branch').run();
  at('Branch').sub.find((i) => i.label === 'Delete worktree…').run();
  at('Copy').sub.find((i) => i.label === 'Folder path').run();
  at('Delete…').run();
  assert.deepEqual(ran, ['archive', 'deleteWorktree', 'copyPath', 'delete']);
});
