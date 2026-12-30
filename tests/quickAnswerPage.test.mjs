// A thread's prompt answered from outside its terminal (QuickAnswer.tsx), with
// real clicks: what its terminal has printed is played in, and the keys
// pressed are caught.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openPage, src, until } from './support/page.mjs';

// Claude Code 2.1.356 in a 120x40 PTY, asking to run a script taller than it.
const tall = readFileSync(new URL('./fixtures/claude-tall-inline-120x40.bin', import.meta.url), 'latin1');
// The prompt answered: every row cleared from the top one, and the screen drawn again.
const answered = `\x1b[H${'\x1b[2K\x1b[1B'.repeat(40)}\x1b[H${Array.from({ length: 34 }, (_, n) => `line ${n}\r\n`).join('')}${'─'.repeat(120)}\r\n❯ \r\n${'─'.repeat(120)}\r\n  ? for shortcuts`;
const utf8 = (s) => Buffer.from(s, 'utf8').toString('latin1');

const page = (output) => `
import { createRoot } from "react-dom/client";
import { createElement, Fragment } from "react";
import { QuickAnswer } from "${src}components/QuickAnswer.tsx";
import { Notice } from "${src}components/Notice.tsx";
import { getState, setState } from "${src}nebula/store.ts";
const agent = { id: "asks", worktree_id: "w", name: "Tidy Headers", kind: "claude", status: "needs_feedback", archived: false, archived_at: 0, alive: true, unseen: false, session_id: "s", claude_session_id: "s", status_changed_at: 2, model: null, effort: null, recent_prompts: [] };
setState({ view: "home", agents: { asks: agent }, selectedSession: null });
const data = Uint8Array.from(${JSON.stringify(output)}, (c) => c.charCodeAt(0));
Object.assign(window, { sent: [], tail: async () => ({ end_seq: data.length, cols: 120, rows: 40, data }), where: () => [getState().view, getState().selectedSession?.Agent ?? null] });
createRoot(document.getElementById("root")).render(createElement(Fragment, null, createElement(QuickAnswer, { agent, onOpen() {} }), createElement(Notice)));
`;
const swap = {
  'nebula/client.ts': (text) =>
    text
      .replace('export function tailOutput(', 'export const tailOutput = (...a) => window.tail(...a);\nfunction realTail(')
      .replace('export function sendInput(', 'export const sendInput = async (_, key) => void window.sent.push(key);\nfunction realSend('),
};

test("a pick that didn't take says so, and its notice opens the thread from wherever you are", { timeout: 90_000 }, async (t) => {
  const { page: p, ready } = await openPage(t, page(tall), { swap });
  const yes = p.getByRole('button', { name: 'Yes', exact: false }).first();
  await ready(yes);
  await yes.click();
  const open = p.getByRole('button', { name: 'Open thread' });
  await open.waitFor();
  assert.equal(await p.locator('.sr-only[role=status]').textContent(), 'Tidy Headers still shows the question, so your pick may not have gone');
  assert.deepEqual(await p.evaluate(() => [window.sent, window.where()]), [['1'], ['home', null]]);
  await open.click();
  await until(() => p.evaluate(() => window.where()), ['sessions', 'asks']);
});

test('a tall prompt answered and cleared from the screen is not offered again', { timeout: 90_000 }, async (t) => {
  const { page: p, ready } = await openPage(t, page(tall + utf8(answered)), { swap });
  await ready(p.locator('.qa-tail'));
  assert.equal(await p.locator('.qa-choice').count(), 0);
  assert.match(await p.locator('.qa-tail').textContent(), /for shortcuts/);
});
