// What CI runs for a pull request (scripts/ci-scope.mjs), and its last word,
// `check` in .github/workflows/ci.yml: run here as the workflow has it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gatedBy, needs, scope } from '../scripts/ci-scope.mjs';
import { readsEvenly } from './support/speed.mjs';

const plain = ['fn add(a: u32, b: u32) -> u32 { a + b }\n'];
const none = { rust: false, macos: false };
const rust = { rust: true, macos: false };
const both = { rust: true, macos: true };

test('frontend, docs and phone files need neither Rust nor a Mac', () => {
  for (const f of ['src/App.tsx', 'src/styles.css', 'docs/testing.md', 'mobile/app.json', 'web/public/sw.js', 'README.md', 'index.html'])
    assert.deepEqual(needs(f, ['x'], false), none, f);
});

test('Rust needs a Mac only when a Mac may treat it differently', () => {
  const f = 'src-tauri/src/git.rs';
  assert.deepEqual(needs(f, plain, false), rust);
  for (const line of [
    '#[cfg(target_os = "macos")]',
    'if cfg!(not(target_os = "linux")) {',
    '#[cfg(target_arch = "aarch64")]',
    'use objc2_app_kit::NSApplication;',
    'use std::os::macos::fs::MetadataExt;',
    'use std::os::linux::fs::MetadataExt;',
    'extern "C" { fn getpid() -> i32; }',
    'Command::new("/usr/bin/open")',
    'Command::new("ps")',
    'Command::new("date")',
    'home.join("Library")',
  ])
    assert.deepEqual(needs(f, [...plain, line], false), both, line);
  // Both systems are unix.
  assert.deepEqual(needs(f, ['#[cfg(unix)]\nuse std::os::unix::fs::PermissionsExt;'], false), rust);
  // Taking a file's last `cfg` out counts: what it was before is read too.
  assert.deepEqual(needs(f, ['#[cfg(target_os = "macos")]', plain[0]], false), both);
  assert.deepEqual(needs(f, plain, true), both);
  assert.deepEqual(needs(f, [], false), both);
});

test('build, bundle, workflow and release files need a Mac, and so does anything unknown', () => {
  for (const f of [
    'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/build.rs', 'src-tauri/tauri.conf.json', 'src-tauri/capabilities/default.json',
    'src-tauri/rust-toolchain.toml', 'src-tauri/icons/icon.icns', 'src-tauri/examples/e2e.rs', '.github/workflows/ci.yml', 'scripts/release.sh',
    'scripts/lib/versions.mjs', 'scripts/ci-scope.mjs', 'package.json', 'package-lock.json', 'vite.config.ts', 'new-folder/file', 'src-tauri/src/new.kind',
    'tests/fixtures/automations/a.plist',
  ])
    assert.deepEqual(needs(f, ['x'], false), both, f);
});

test("what the Rust tests read from tests/ needs them, and a test that runs programs needs a Mac", () => {
  assert.deepEqual(needs('tests/fixtures/moments/a/log.jsonl', ['x'], false), rust);
  assert.deepEqual(needs('tests/prs.test.mjs', ["import test from 'node:test';"], false), none);
  assert.deepEqual(needs('tests/leadOnce.test.mjs', ["import { app } from './support/leadApp.mjs';"], false), { rust: false, macos: true });
  assert.deepEqual(needs('tests/support/leadApp.mjs', ["import { spawn } from 'node:child_process';"], false), { rust: false, macos: true });
});

test('a file only a Mac compiles is known by the `mod` line that says so', () => {
  assert.deepEqual(gatedBy('src-tauri/src/phone_serve/service.rs', '#[cfg(target_os = "macos")]\n#[path = "launchd.rs"]\nmod system;\n'), [
    'src-tauri/src/phone_serve/launchd.rs', 'src-tauri/src/phone_serve/service/system.rs', 'src-tauri/src/phone_serve/service/system/',
  ]);
  assert.deepEqual(gatedBy('src-tauri/src/lib.rs', '#[cfg(any(\n    target_os = "macos",\n    test\n))]\npub(crate) mod dock;\nmod git;\n'), ['src-tauri/src/dock.rs', 'src-tauri/src/dock/']);
  assert.deepEqual(gatedBy('src-tauri/src/pick.rs', '#[cfg(target_os = "macos")]\nmod mac;\n'), ['src-tauri/src/pick/mac.rs', 'src-tauri/src/pick/mac/']);
  assert.deepEqual(gatedBy('src-tauri/src/lib.rs', '#[cfg(test)]\nmod tests;\n#[cfg(target_os = "macos")]\nmod inline {\n}\n'), []);
  // However it's written.
  const found = ['src-tauri/src/mac.rs', 'src-tauri/src/imp.rs', 'src-tauri/src/imp/'];
  for (const above of [
    '#[path = "mac.rs"]\n#[cfg(target_os = "macos")]\n',
    '#[cfg(target_os = "macos")]\n// The Dock.\n#[path = "mac.rs"]\n',
    '#[cfg(test)]\n#[cfg(target_os = "macos")]\n/* a\n b */\n#[path = "mac.rs"]\n',
    '#[cfg_attr(target_os = "macos", path = "mac.rs")]\n',
  ])
    assert.deepEqual(gatedBy('src-tauri/src/lib.rs', `mod git;\n${above}pub mod imp;\n`), found, above);
  // Comments with no `mod` under them are passed over, not gone through every way they could be split.
  // It does look on from each of them, so twice as many take four times as long, and no more.
  const loose = (n) => '/* a */\n'.repeat(n) + '// b\n'.repeat(n) + '#[c]\n'.repeat(n);
  const gated = (text) => gatedBy('src-tauri/src/lib.rs', text);
  assert.deepEqual(gated(loose(200)), []);
  readsEvenly(gated, loose, 400, 'comments', 2);
  const gates = ['src-tauri/src/dock/'];
  assert.deepEqual(scope(['src-tauri/src/git.rs', 'src-tauri/src/dock/tile.rs'], () => plain, gates), { rust: 'src-tauri/src/git.rs', macos: 'src-tauri/src/dock/tile.rs' });
});

test('a change nothing was found in needs everything', () => {
  assert.deepEqual(scope([], () => []), { rust: 'no changed files found', macos: 'no changed files found' });
});

test('it reads a merge commit: the whole PR, moved and removed files too', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-scope-'));
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
    const put = (f, text) => {
      mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      writeFileSync(path.join(dir, f), text);
    };
    /** A PR with these commits, merged as GitHub does, and what it needs. */
    const pr = (name, ...commits) => {
      git('checkout', '-q', '-b', name, 'main');
      for (const c of commits) {
        c();
        git('add', '-A');
        git('commit', '-qm', name);
      }
      git('checkout', '-q', '--detach', 'main');
      git('merge', '-q', '--no-ff', '-m', 'merge', name);
      const out = path.join(dir, '.git/out');
      writeFileSync(out, '');
      execFileSync('node', [path.resolve('scripts/ci-scope.mjs')], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: out } });
      return readFileSync(out, 'utf8');
    };
    git('init', '-q', '-b', 'main');
    put('src/a.ts', 'a');
    put('src-tauri/src/lib.rs', '#[cfg(target_os = "macos")]\nmod dock;\nmod git;\n');
    put('src-tauri/src/dock.rs', plain[0]);
    put('src-tauri/src/git.rs', plain[0]);
    put('src-tauri/build.rs', 'fn main() {}');
    git('add', '-A');
    git('commit', '-qm', 'base');
    assert.equal(pr('front', () => put('src/a.ts', 'b')), 'rust=false\nmacos=false\n');
    assert.equal(pr('rust', () => put('src-tauri/src/git.rs', '// new\n')), 'rust=true\nmacos=false\n');
    assert.equal(pr('gated', () => put('src-tauri/src/dock.rs', '// new\n')), 'rust=true\nmacos=true\n');
    assert.equal(pr('removed', () => rmSync(path.join(dir, 'src-tauri/src/dock.rs'))), 'rust=true\nmacos=true\n');
    assert.equal(pr('moved', () => git('mv', 'src-tauri/build.rs', 'docs.md')), 'rust=true\nmacos=true\n');
    // The last commit alone is frontend; the PR isn't.
    assert.equal(pr('two', () => put('src-tauri/build.rs', '//'), () => put('src/a.ts', 'c')), 'rust=true\nmacos=true\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the workflow ----

const yml = readFileSync('.github/workflows/ci.yml', 'utf8');
/** Each job's own lines, by its key. */
const jobs = Object.fromEntries(
  yml.slice(yml.indexOf('\njobs:\n') + 7).split(/^(?=  [\w-]+:$)/m).map((t) => [/^  ([\w-]+):$/m.exec(t)?.[1], t]).filter(([k]) => k),
);

/** `check`'s script, with these jobs' results. */
const checked = (over = {}) => {
  const run = jobs.check.slice(jobs.check.indexOf('run: |\n') + 7).replace(/^ {10}/gm, '');
  const env = { EVERYTHING: 'false', SCOPE: 'success', FRONTEND: 'success', RUST: 'success', MAC_LINT: 'success', MACOS: 'success', NEED_RUST: 'true', NEED_MACOS: 'true', ...over };
  return spawnSync('bash', ['-e', '-c', run], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).status === 0;
};
const skipped = { RUST: 'skipped', MAC_LINT: 'skipped', MACOS: 'skipped', NEED_RUST: 'false', NEED_MACOS: 'false' };

test('`check` passes when what was needed passed and the rest was skipped', () => {
  assert.equal(checked(), true);
  assert.equal(checked(skipped), true);
  assert.equal(checked({ MACOS: 'skipped', NEED_MACOS: 'false' }), true);
});

test('`check` fails for anything needed that failed, was cancelled, was skipped or never said', () => {
  for (const job of ['SCOPE', 'FRONTEND', 'RUST', 'MAC_LINT', 'MACOS'])
    for (const how of ['failure', 'cancelled', 'skipped', '']) assert.equal(checked({ [job]: how }), false, `${job} ${how}`);
  for (const how of ['failure', 'cancelled', 'skipped']) assert.equal(checked({ ...skipped, FRONTEND: how }), false, how);
  // Skipped, and `scope` never said they weren't needed.
  assert.equal(checked({ ...skipped, NEED_MACOS: '' }), false);
  assert.equal(checked({ ...skipped, NEED_RUST: '' }), false);
  // On main nothing may be skipped, whatever `scope` said.
  assert.equal(checked({ ...skipped, EVERYTHING: 'true' }), false);
  assert.equal(checked({ ...skipped, EVERYTHING: '' }), false);
});

test('`check` waits for every other job, always runs, and no job can fail quietly', () => {
  const others = Object.keys(jobs).filter((j) => j !== 'check');
  assert.deepEqual(others, ['scope', 'frontend', 'rust', 'mac-lint', 'macos']);
  assert.match(jobs.check, /^ {4}name: check$/m);
  assert.match(jobs.check, /^ {4}if: always\(\)$/m);
  assert.deepEqual(/^ {4}needs: \[(.*)\]$/m.exec(jobs.check)[1].split(', '), others);
  for (const j of others) {
    assert.ok(jobs.check.includes(`needs.${j}.result }}`), j);
    assert.match(jobs.check, new RegExp(`^ {10}job ${j} `, 'm'));
  }
  assert.doesNotMatch(yml, /continue-on-error/);
});

test("CI can't be given more than reading the repo, or this house's own machines", () => {
  assert.match(yml, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal(yml.match(/permissions:/g).length, 1);
  assert.doesNotMatch(yml, /pull_request_target|secrets\.|self-hosted/);
  for (const [name, text] of Object.entries(jobs)) assert.match(text, /^ {4}runs-on: (ubuntu|macos)-latest$/m, name);
});
