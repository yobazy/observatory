import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import xterm from '@xterm/xterm';
import { replayScreen } from '../src/nebula/replay.ts';
import { findQuestion } from '../src/nebula/question.ts';
import { CUT, aboutOf } from '../src/nebula/tallPrompt.ts';
import { checkWait } from '../src/nebula/waitCheck.ts';

// Claude Code 2.1.346 in a 120x40 PTY, asking to run an MCP tool's 22-line
// SQL: a prompt nearly as tall as the terminal.
const mcpPrompt = readFileSync(new URL('./fixtures/claude-mcp-prompt-120x40.bin', import.meta.url));
const make = (opts) => new xterm.Terminal(opts);

test('a tall MCP prompt is read when the app last saw the PTY smaller than it is now', async () => {
  for (const size of [{ cols: 100, rows: 40 }, { cols: 120, rows: 24 }, { cols: 80, rows: 30 }]) {
    const screen = await replayScreen(make, mcpPrompt, size);
    const q = findQuestion(screen);
    assert.equal(q?.prompt, 'This tool: supa — Execute Sql Do you want to proceed?', `${size.cols}x${size.rows}`);
    assert.deepEqual(
      q.choices.map((c) => c.label),
      ['Yes', "Yes, and don't ask again for this tool in this project", 'No'],
    );
    assert.equal(checkWait({ since: 0, screen }), 'waiting');
  }
});

test('the screen is the PTY rows the app knows, ending at the last text', async () => {
  const screen = await replayScreen(make, mcpPrompt, { cols: 120, rows: 40 });
  assert.equal(screen.length, 40);
  assert.equal(screen.at(-1), ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel');
  assert.equal(screen.at(-4), '   2. Yes, and don\'t ask again for this tool in this project');
});

test('a row the terminal wrapped joins the one before it when unwrapping', async () => {
  // Wider than the replay's own grid, so it wraps there too.
  const plain = await replayScreen(make, `${'x'.repeat(450)}\r\n`, { cols: 80, rows: 10 });
  assert.equal(plain[0], 'x'.repeat(400));
  assert.equal(plain[1], 'x'.repeat(50));
  const joined = await replayScreen(make, `${'x'.repeat(450)}\r\n`, { cols: 80, rows: 10 }, true);
  assert.deepEqual(joined, ['x'.repeat(450)]);
});

// Claude Code 2.1.356 in a 120x40 PTY, asking to run a 65-line script it
// described as "Rewrite the header copy", drawn inline and full-screen.
const tall = (how) => readFileSync(new URL(`./fixtures/claude-tall-${how}-120x40.bin`, import.meta.url));

test('a prompt taller than the terminal is read back from its top', async () => {
  for (const size of [{ cols: 120, rows: 40 }, { cols: 100, rows: 24 }]) {
    const q = findQuestion(await replayScreen(make, tall('inline'), size));
    assert.equal(q.prompt, 'Do you want to proceed?');
    assert.deepEqual(q.detail.slice(0, 6), [
      'Bash command',
      'Rewrite the header copy',
      '',
      "python3 - <<'E'",
      'def r(a, b):',
      "    open('out.txt', 'a').write(a + b)",
    ]);
    assert.equal(q.detail.at(-1), 'E');
    assert.equal(q.detail.length, 67);
  }
});

test("one drawn full-screen, whose top isn't kept, shows what's left and says so", async () => {
  const q = findQuestion(await replayScreen(make, tall('fullscreen'), { cols: 120, rows: 40 }));
  assert.equal(q.detail[0], CUT);
  assert.match(q.detail[1], /^r\('old-\d\d'/);
  assert.equal(q.detail.at(-1), 'E');
  assert.equal(q.choices.length, 4);
});

test('a panel says what it is on a line of its own', () => {
  assert.deepEqual(aboutOf(['Bash command', 'Rewrite the header copy', '', 'python3 x.py']), { about: 'Bash command · Rewrite the header copy', body: ['python3 x.py'] });
  assert.deepEqual(aboutOf(['Bash command', '', 'npm test', '', 'Run the tests']), { about: 'Bash command', body: ['npm test', '', 'Run the tests'] });
  assert.deepEqual(aboutOf([CUT, 'E']), { about: CUT, body: ['E'] });
  assert.deepEqual(aboutOf(['MCP server “x” requests your input']), { about: null, body: ['MCP server “x” requests your input'] });
});
