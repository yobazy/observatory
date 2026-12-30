// scripts/live-branch.mjs: which PRs go into `live`, and putting them
// together in a real repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assemble, Busy, clearLock, failedReview, message, reasonOut, starved, verdict } from '../scripts/live-branch.mjs';

const pr = (over = {}) => ({
  number: 7,
  title: 'A change',
  isDraft: false,
  isCrossRepository: false,
  author: { login: 'yobazy' },
  baseRefName: 'main',
  labels: [],
  statusCheckRollup: [{ name: 'what to run', conclusion: 'SUCCESS' }, { name: 'macos', conclusion: 'SKIPPED' }, { name: 'check', conclusion: 'SUCCESS' }],
  ...over,
});
const running = [{ status: 'IN_PROGRESS', conclusion: '' }];

test('a PR is in before its review, held or with checks still running', () => {
  assert.equal(reasonOut(pr(), ['src/App.tsx']), null);
  assert.equal(reasonOut(pr({ labels: [{ name: 'hold' }] }), ['src/App.tsx']), null);
  assert.equal(reasonOut(pr({ statusCheckRollup: running }), ['src/App.tsx']), null);
  // Rust waits for them: pc can't build the Mac's.
  assert.equal(reasonOut(pr({ statusCheckRollup: running }), ['src-tauri/src/git.rs']), 'waiting for its checks');
  assert.equal(reasonOut(pr({ statusCheckRollup: [] }), ['src-tauri/src/git.rs']), 'waiting for its checks');
  assert.equal(reasonOut(pr(), ['src-tauri/src/git.rs']), null);
  // Between two jobs, before `check` is there: all green so far isn't passed.
  assert.equal(reasonOut(pr({ statusCheckRollup: [{ name: 'what to run', conclusion: 'SUCCESS' }] }), ['src-tauri/src/git.rs']), 'waiting for its checks');
});

test("a draft, a stranger's, a failed one and one on another branch stay out", () => {
  assert.equal(reasonOut(pr({ isDraft: true }), []), 'draft');
  assert.equal(reasonOut(pr({ isCrossRepository: true, labels: [{ name: 'live-ok' }] }), []), 'from someone else');
  assert.equal(reasonOut(pr({ author: { login: 'someone' } }), []), 'from someone else');
  assert.equal(reasonOut(pr({ baseRefName: 'other' }), []), 'based on other');
  assert.equal(reasonOut(pr({ labels: [{ name: 'not-live' }] }), []), 'labelled not-live');
  assert.equal(reasonOut(pr({ failed: true, labels: [{ name: 'live-ok' }] }), []), 'failed its review');
  assert.equal(reasonOut(pr({ statusCheckRollup: [{ conclusion: 'FAILURE' }] }), ['src/App.tsx']), 'its checks failed');
});

test('what threads may do, deleting, stopping and access wait for the review', () => {
  for (const f of ['src-tauri/src/permissions.rs', 'src-tauri/src/scope_guard/shell_paths.rs', 'src-tauri/src/load/sweep.rs', 'src-tauri/src/serve/auth.rs', 'src/nebula/cleanupRunner.ts', 'src-tauri/tauri.conf.json'])
    assert.match(reasonOut(pr(), ['src/App.tsx', f]) ?? 'in', /^waits for review: /, f);
  // Only its tests, or let in by hand.
  assert.equal(reasonOut(pr(), ['src-tauri/src/permissions_tests.rs']), null);
  assert.equal(reasonOut(pr({ labels: [{ name: 'live-ok' }] }), ['src-tauri/src/permissions.rs']), null);
  // Anywhere else in the app, by what it adds.
  assert.equal(reasonOut(pr(), ['src-tauri/src/notes.rs'], { 'src-tauri/src/notes.rs': ['    std::fs::remove_dir_all(dir)?;'] }), 'waits for review: deleting or stopping things');
  assert.equal(reasonOut(pr(), ['src/nebula/x.ts'], { 'src/nebula/x.ts': ['await request("DeleteWorktree", { id });'] }), 'waits for review: deleting or stopping things');
  assert.equal(reasonOut(pr(), ['tests/x.test.mjs'], { 'tests/x.test.mjs': ['rmSync(root)'] }), null);
});

test('a failed review counts until something is pushed after it, and only ours', () => {
  const said = (body, createdAt, login = 'yobazy') => ({ body, createdAt, author: { login } });
  const fail = said('**Not ready**\n\nVERDICT: FAIL', '2026-12-19T10:00:00Z');
  assert.equal(failedReview([fail], '2026-12-19T09:00:00Z'), true);
  assert.equal(failedReview([fail], '2026-12-19T11:00:00Z'), false);
  assert.equal(failedReview([fail, said('Fine\nVERDICT: PASS', '2026-12-19T10:30:00Z')], '2026-12-19T09:00:00Z'), false);
  assert.equal(failedReview([said('VERDICT: FAIL', '2026-12-19T10:00:00Z', 'someone')], '2026-12-19T09:00:00Z'), false);
});

test('the message says what is in and what is not', () => {
  assert.equal(message([], []), 'main');
  assert.equal(
    message([pr(), pr({ number: 9, title: 'Another' })], [{ number: 3, why: 'draft' }]),
    'main + #7, #9\n\nLeft out: #3 (draft)\n\n- #7 A change\n- #9 Another',
  );
});

test('a check that failed because pc was struggling blames no PR', () => {
  const calm = 'some avg10=0.00 avg60=0.40 avg300=0.20 total=1\nfull avg10=0.00 avg60=0.10 avg300=0.10 total=1\n';
  const stuck = 'some avg10=76.00 avg60=81.28 avg300=72.36 total=1\nfull avg10=40.00 avg60=48.33 avg300=48.00 total=1\n';
  const mem = (gb) => `MemTotal:       32779776 kB\nMemAvailable:   ${gb * 1024 * 1024} kB\n`;
  assert.equal(starved(calm, mem(12)), false);
  assert.equal(starved(stuck, mem(12)), true);
  assert.equal(starved(calm, mem(1)), true);
  // Not Linux: nothing to go by.
  assert.equal(starved('', ''), false);
  assert.equal(verdict({ status: 0 }, true), true);
  assert.equal(verdict({ status: 1 }, false), false);
  assert.throws(() => verdict({ status: 1 }, true), Busy);
  assert.throws(() => verdict({ status: 75 }, false), Busy);
  assert.throws(() => verdict({ status: null }, false), Busy);
});

test("a killed run's lock is cleared once it's old", () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'live-lock-'));
  try {
    const lock = path.join(dir, '.git', 'index.lock');
    mkdirSync(path.dirname(lock));
    assert.equal(clearLock(dir), false);
    writeFileSync(lock, '');
    assert.equal(clearLock(dir), false);
    const old = new Date(Date.now() - 11 * 60_000);
    utimesSync(lock, old, old);
    assert.equal(clearLock(dir), true);
    assert.equal(existsSync(lock), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PRs go on oldest first; one that clashes or breaks it is left out and the rest stay', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'live-branch-'));
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    const write = (f, s) => writeFileSync(path.join(dir, f), s);
    write('a.txt', 'one\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    const branch = (number, f, s) => {
      git('checkout', '-q', '-b', `b${number}`, base);
      write(f, s);
      git('add', '-A');
      git('commit', '-qm', `b${number}`);
      return { number, title: `b${number}`, headRefOid: git('rev-parse', 'HEAD') };
    };
    const prs = [branch(1, 'a.txt', 'two\n'), branch(2, 'a.txt', 'three\n'), branch(3, 'bad.txt', 'x'), branch(4, 'good.txt', 'y')];
    const has = (f) => {
      try {
        return readFileSync(path.join(dir, f), 'utf8');
      } catch {
        return null;
      }
    };
    const got = assemble(dir, base, prs, () => has('bad.txt') === null);
    assert.deepEqual(got.used.map((p) => p.number), [1, 4]);
    assert.deepEqual(got.out, [
      { number: 2, why: 'clashes with main or another PR' },
      { number: 3, why: 'breaks the build or the tests' },
    ]);
    assert.deepEqual([has('a.txt'), has('bad.txt'), has('good.txt')], ['two\n', null, 'y']);
    assert.equal(git('status', '--porcelain'), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
