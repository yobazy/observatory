import test from 'node:test';
import assert from 'node:assert/strict';
import { afterUpdate, cardRows, linePercent, offerKey, offerLine, runResult, statusLine } from '../src/nebula/agentCliCheck.ts';

const cli = (over) => ({
  id: 'claude',
  name: 'Claude Code',
  installed: '2.1.340',
  latest: '2.1.341',
  newer: true,
  command: 'claude update',
  runnable: true,
  how: 'own',
  error: null,
  ...over,
});

test('the card offers a newer release once, and closing it hides that release until the next one', () => {
  const claude = cli();
  const codex = cli({ id: 'codex', name: 'Codex', installed: '0.130.0', latest: '0.130.0', newer: false });
  assert.deepEqual(cardRows([claude, codex], {}, new Set()).map((c) => c.id), ['claude']);
  const closed = new Set([offerKey(claude)]);
  assert.deepEqual(cardRows([claude, codex], {}, closed), []);
  // A newer release than the one you closed is a new offer.
  assert.deepEqual(cardRows([cli({ latest: '2.1.342' })], {}, closed).map((c) => c.id), ['claude']);
});

test('an update you started stays on the card through its result, even after closing the offer', () => {
  const claude = cli();
  const closed = new Set([offerKey(claude)]);
  const running = { claude: { kind: 'running', line: null } };
  assert.deepEqual(cardRows([claude], running, closed).map((c) => c.id), ['claude']);
  const done = afterUpdate([claude], 'claude', '2.1.341');
  assert.deepEqual(done, [cli({ installed: '2.1.341', newer: false })]);
  assert.deepEqual(cardRows(done, { claude: { kind: 'done', version: '2.1.341' } }, new Set()).map((c) => c.id), ['claude']);
  assert.deepEqual(cardRows(done, {}, new Set()), []);
});

test('the card and Settings say what is out and what you have', () => {
  assert.equal(offerLine(cli()), 'Claude Code 2.1.341 is out (you have 2.1.340)');
  assert.equal(statusLine(cli()), '2.1.340 · 2.1.341 is out');
  assert.equal(statusLine(cli({ latest: '2.1.340', newer: false })), '2.1.340 · up to date');
  assert.equal(
    statusLine(cli({ latest: null, newer: false, error: 'npm exited with 1' })),
    "2.1.340 · couldn't look up the latest (npm exited with 1)",
  );
});

test('an update counts as done only with a new version, and a silent failure still says something', () => {
  assert.deepEqual(runResult({ ok: true, command: 'claude update', output: 'Updated', version: '2.1.341' }, 'Claude Code'), {
    kind: 'done',
    version: '2.1.341',
  });
  assert.deepEqual(runResult({ ok: false, command: 'npm install -g @openai/codex@latest', output: '  ', version: '0.130.0' }, 'Codex'), {
    kind: 'failed',
    command: 'npm install -g @openai/codex@latest',
    output: "Codex's update printed nothing.",
  });
  assert.deepEqual(runResult({ ok: false, command: 'claude update', output: 'EACCES\n', version: null }, 'Claude Code'), {
    kind: 'failed',
    command: 'claude update',
    output: 'EACCES',
  });
});

test("an update's bar fills only when its output gives a percentage", () => {
  assert.equal(linePercent('Downloading Claude Code 2.1.341… 45%'), 45);
  assert.equal(linePercent('######                    27.3%'), 27.3);
  assert.equal(linePercent('codex: 100% · sandbox: 12 %'), 12);
  // The steps Codex's installer prints, a redraw cut short, and nothing yet.
  assert.equal(linePercent('==> Downloading Codex CLI'), null);
  assert.equal(linePercent('==> Updating Codex CLI from 0.179.0 to 0.180.0'), null);
  assert.equal(linePercent('1250% of what it was'), null);
  assert.equal(linePercent('140%'), null);
  assert.equal(linePercent(null), null);
});
