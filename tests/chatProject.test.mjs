// A chat's Project button (S202) in a real browser: it fills in Create new
// project, and once that's made the chat moves there. A project that isn't
// made, or a thread that isn't a chat, moves nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const F = '```';
const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement, Fragment } from "react";
import { Reply } from "${src}components/reader/Cards.tsx";
import { AddProjectHost } from "${src}components/AddProjectDialog.tsx";
import { setState, getState } from "${src}nebula/store.ts";
import { useMoveRequests } from "${src}nebula/moveThread.ts";
const agent = { id: "a", worktree_id: "w", name: "Garden", kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: null, claude_session_id: null, status_changed_at: 1000, model: null, effort: null, recent_prompts: [{ text: "a planner for my garden", submitted_at: 1 }] };
setState({ loaded: true, selectedProject: "p", selectedSession: { Agent: "a" }, agents: { a: agent }, projects: { p: { id: "p", name: "Chats", repo_path: window.__folder } }, worktrees: { w: { id: "w", project_id: "p", branch: "main", path: window.__folder, is_main: true } } });
window.app = { getState, moves: [], made: [] };
function Page() {
  useMoveRequests((m) => window.app.moves.push({ agent: m.agent.id, projectId: m.projectId, prompt: m.prompt }));
  return createElement(Fragment, null, createElement(Reply, { text: ${JSON.stringify(`Sure.\n\n${F}obs-do\nProject: garden-planner\n${F}`)}, from: "a", live: true, sent: false, picks: {}, onPick() {} }), createElement(AddProjectHost));
}
createRoot(document.getElementById("root")).render(createElement(Page));
`;
// No machine here to make a folder on: what the dialog asks for is kept.
const swap = {
  '/nebula/addProjectOps.ts': (s) =>
    s
      .replace('export async function projectsFolderOn(', 'export async function projectsFolderOn(_: string | null) { return { folder: "/home/me/Programming", home: "/home/me" }; }\nasync function unusedFolderOn(')
      .replace('export async function isFreeOn(', 'export async function isFreeOn(..._: unknown[]) { return true; }\nasync function unusedFreeOn(')
      .replace('export async function addAndOpen(', `export async function addAndOpen(machine: string | null, path: string, kind: string, _: unknown, __: boolean, select: boolean) {
  (window as any).app.made.push({ machine, path, kind, select });
  setState((s) => ({ projects: { ...s.projects, n: { id: "n", name: "garden-planner", repo_path: path, sort_order: 1 } as Project } }));
  return "n";
}
async function unusedAdd(`)
      .replace(/export const createProjectOn = [\s\S]*?;\n/, 'export const createProjectOn = async (_: string | null, parent: string, name: string) => `${parent}/${name}`;\n'),
};
const open = async (t, folder) => {
  const { page, ready } = await openPage(t, PAGE, { swap, before: [(f) => Object.assign(window, { __folder: f }), folder] });
  await ready(page.locator('.rb-do'));
  await page.getByRole('button', { name: 'New project…' }).click();
  await page.getByRole('dialog').waitFor();
  return page;
};
const app = (page) => page.evaluate(() => ({ made: window.app.made, moves: window.app.moves, on: window.app.getState().selectedSession }));

test("a chat's project is made under the name it gave, and the chat goes on there", { timeout: 90_000 }, async (t) => {
  const page = await open(t, '/home/me/.local/share/observatory/chats');
  assert.equal(await page.getByLabel('Name').inputValue(), 'garden-planner');
  assert.deepEqual(await app(page), { made: [], moves: [], on: { Agent: 'a' } });
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForFunction(() => window.app.moves.length === 1);
  const got = await app(page);
  assert.deepEqual(got.made, [{ machine: null, path: '/home/me/Programming/garden-planner', kind: 'create', select: false }]);
  assert.equal(got.moves[0].agent, 'a');
  assert.equal(got.moves[0].projectId, 'n');
  assert.match(got.moves[0].prompt, /a planner for my garden/);
});

test('closed without making it, the chat stays where it is', { timeout: 90_000 }, async (t) => {
  const page = await open(t, '/home/me/.local/share/observatory/chats');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(await app(page), { made: [], moves: [], on: { Agent: 'a' } });
});

test("a thread in a project makes one too, and isn't moved out of its own", { timeout: 90_000 }, async (t) => {
  const page = await open(t, '/home/me/Programming/shop');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForFunction(() => window.app.made.length === 1);
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.deepEqual((await app(page)).moves, []);
});
