import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import xterm from '@xterm/xterm';
import { replayScreen } from '../src/nebula/replay.ts';
import { findQuestion } from '../src/nebula/question.ts';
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
