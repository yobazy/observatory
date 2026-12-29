// The panel over an open thread with another's prompt (WaitingPanel.tsx), with
// real clicks. The prompt itself (QuickAnswer.tsx) is stood in by a button.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, pause, src, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { WaitingPanel } from "${src}components/WaitingPanel.tsx";
import { setState } from "${src}nebula/store.ts";
const agent = (id, status, at) => ({ id, worktree_id: "w", name: id, kind: "claude", status, archived: false, archived_at: 0, alive: true, unseen: false, session_id: id, claude_session_id: id, status_changed_at: at, model: null, effort: null, recent_prompts: [] });
const show = (...agents) => setState({ view: "sessions", agents: Object.fromEntries(agents.map((a) => [a.id, a])), selectedSession: { Agent: "mine" } });
Object.assign(window, { agent, show, picked: [] });
show(agent("mine", "running", 1), agent("one", "needs_feedback", 2), agent("two", "needs_feedback", 3));
createRoot(document.getElementById("root")).render(createElement("div", { style: { position: "relative", height: 600 } }, createElement(WaitingPanel)));
`;
const STUB = `
import { createElement, useLayoutEffect } from "react";
export function QuickAnswer({ agent, onAsk }) {
  useLayoutEffect(() => onAsk("may I"), []);
  return createElement("button", { onClick: () => window.picked.push(agent.id) }, "Yes");
}`;

const open = async (t) => {
  const { page, ready } = await openPage(t, PAGE, { swap: { 'components/QuickAnswer.tsx': () => STUB } });
  await ready(page.locator('.waiting-panel'));
  return page;
};
const up = (page) => () => page.evaluate(() => document.querySelector('.waiting-panel:not([aria-hidden]) .waiting-name')?.textContent ?? null);
const picked = (page) => () => page.evaluate(() => window.picked);

test("a click meant for the last question doesn't answer the one that took its place", { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await until(() => page.evaluate(() => document.querySelector('.waiting-ask').inert), false);
  // Its thread goes on, and the next comes up under a pointer already pressing.
  await page.evaluate(() => {
    window.show(window.agent('mine', 'running', 1), window.agent('two', 'needs_feedback', 3));
    return new Promise((r) => requestAnimationFrame(() => {
      const b = document.querySelector('.waiting-ask button').getBoundingClientRect();
      document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.click();
      r();
    }));
  });
  assert.equal(await up(page)(), 'two');
  assert.deepEqual(await picked(page)(), []);
  await page.getByRole('button', { name: 'Yes' }).click();
  await until(picked(page), ['two']);
});

test("the open thread's own prompt comes first, and Not now puts one away here", { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  assert.equal(await up(page)(), 'one');
  await page.getByRole('button', { name: 'Not now' }).click();
  await until(up(page), 'two');
  await page.evaluate(() => window.show(window.agent('mine', 'needs_feedback', 4), window.agent('two', 'needs_feedback', 3)));
  await until(up(page), null);
  await pause(page, 50);
  await page.evaluate(() => window.show(window.agent('mine', 'running', 5), window.agent('one', 'needs_feedback', 2), window.agent('two', 'needs_feedback', 3)));
  await until(up(page), 'two');
});
