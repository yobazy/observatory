// New task's project picker (S202) in a real browser, with the list filtered
// to one machine: the project it names is the one Start uses, also when the
// filter hides that project. One just made starts on the machine it was made
// on, and the keys stay in Add a project while it's over New task.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const F = '```';
const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement, Fragment, useState } from "react";
import { Reply } from "${src}components/reader/Cards.tsx";
import { LaunchDialog } from "${src}components/LaunchDialog.tsx";
import { AddProjectHost, openAddProject } from "${src}components/AddProjectDialog.tsx";
import { setState, getState } from "${src}nebula/store.ts";
import { moveLaunch, useMoveRequests } from "${src}nebula/moveThread.ts";
const agent = { id: "a", worktree_id: "cw", name: "Garden", kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: null, claude_session_id: null, status_changed_at: 1000, model: null, effort: null, recent_prompts: [{ text: "a planner for my garden", submitted_at: 1 }] };
const project = (id, name, repo_path) => ({ id, name, repo_path, sort_order: 0 });
const main = (id, project_id, path) => ({ id, project_id, branch: "main", path, is_main: true, sort_order: 0 });
setState((s) => ({
  loaded: true,
  // pc is connected, and the list shows only what's on it: alpha and beta.
  prefs: { ...s.prefs, machineList: [{ name: "pc", url: "https://pc.example:7443" }] },
  hubs: { pc: { url: "https://pc.example:7443", state: "connected", since: null, reason: null, loaded: true } },
  machineFilter: "pc",
  machineOf: { alpha: "pc", beta: "pc", aw: "pc", bw: "pc" },
  selectedProject: "alpha",
  selectedSession: null,
  agents: { a: agent },
  projects: { alpha: project("alpha", "alpha", "/srv/alpha"), beta: project("beta", "beta", "/srv/beta"), chats: project("chats", "Chats", "/home/me/.local/share/observatory/chats") },
  worktrees: { aw: main("aw", "alpha", "/srv/alpha"), bw: main("bw", "beta", "/srv/beta"), cw: main("cw", "chats", "/home/me/.local/share/observatory/chats") },
}));
// An older garden-planner on one machine ("here" is this Mac), where its last task ran.
const old = window.__old;
if (old) setState((s) => ({
  prefs: { ...s.prefs, lastMachine: { "garden-planner": old } },
  projects: { ...s.projects, o: project("o", "garden-planner", "/old/garden-planner") },
  worktrees: { ...s.worktrees, ow: main("ow", "o", "/old/garden-planner") },
  // The chat is on the other one.
  machineOf: old === "here" ? { ...s.machineOf, chats: "pc", cw: "pc", a: "pc" } : { ...s.machineOf, o: old, ow: old },
}));
// And one on pc, in another folder.
if (window.__older) setState((s) => ({
  projects: { ...s.projects, x: project("x", "garden-planner", "/older/garden-planner") },
  worktrees: { ...s.worktrees, xw: main("xw", "x", "/older/garden-planner") },
  machineOf: { ...s.machineOf, x: "pc", xw: "pc" },
}));
window.app = { getState, openAddProject, sent: [] };
function Page() {
  const [launch, setLaunch] = useState(null);
  useMoveRequests((m) => setLaunch(moveLaunch(m)));
  return createElement(Fragment, null,
    createElement("button", { onClick: () => setLaunch({ pickProject: true }) }, "Quick capture"),
    createElement(Reply, { text: ${JSON.stringify(`Sure.\n\n${F}obs-do\nProject: garden-planner\n${F}`)}, from: "a", live: true, sent: false, picks: {}, onPick() {} }),
    launch && createElement(LaunchDialog, { initialWorktree: null, ...launch, onClose: () => setLaunch(null) }),
    createElement(AddProjectHost));
}
createRoot(document.getElementById("root")).render(createElement(Page));
`;
// No machine here to make a folder on, and no nebula: what Start asks of it is kept.
const swap = {
  '/nebula/client.ts': (s) => s.replace('  | null = null;\n\n/** The web build', '  | null = (variant, body) => { (window as any).app.sent.push({ variant, body }); return variant === "CreateAgent" ? { Agent: "new" } : null; };\n\n/** The web build'),
  '/nebula/addProjectOps.ts': (s) =>
    s
      .replace('export async function projectsFolderOn(', 'export async function projectsFolderOn(_: string | null) { return { folder: "/home/me/Programming", home: "/home/me" }; }\nasync function unusedFolderOn(')
      .replace('export async function isFreeOn(', 'export async function isFreeOn(..._: unknown[]) { return true; }\nasync function unusedFreeOn(')
      .replace('export async function addAndOpen(', `export async function addAndOpen(machine: string | null, path: string) {
  setState((s) => ({
    projects: { ...s.projects, n: { id: "n", name: "garden-planner", repo_path: path, sort_order: 1 } as Project },
    worktrees: { ...s.worktrees, nw: { id: "nw", project_id: "n", branch: "main", path, is_main: true, sort_order: 0 } as any },
    machineOf: machine ? { ...s.machineOf, n: machine, nw: machine } : s.machineOf,
  }));
  return "n";
}
async function unusedAdd(`)
      .replace(/export const createProjectOn = [\s\S]*?;\n/, 'export const createProjectOn = async (_: string | null, parent: string, name: string) => ((window as any).__slow ? new Promise<string>(() => {}) : `${parent}/${name}`);\n'),
};

const open = async (t, set = {}) => {
  const { page, ready } = await openPage(t, PAGE, { swap, before: [(s) => Object.assign(window, s), set] });
  await ready(page.locator('.rb-do'));
  return page;
};
const picker = (page) => page.getByLabel('Project', { exact: true });
/** What the title reads as, not the value React was given. */
const named = (page) => picker(page).evaluate((el) => el.selectedOptions[0]?.textContent);
const listed = (page) => picker(page).evaluate((el) => [...el.options].map((o) => o.textContent));
/** The checkout Start asks nebula for the thread in. */
async function start(page) {
  await page.getByRole('button', { name: /^Start/ }).click();
  await page.waitForFunction(() => window.app.sent.some((r) => r.variant === 'CreateAgent'));
  return page.evaluate(() => window.app.sent.filter((r) => r.variant === 'CreateAgent').map((r) => r.body.worktree));
}

test('a project just made on a machine the list is filtered away from is the one named, and the one started in', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.getByRole('button', { name: 'Quick capture' }).click();
  assert.deepEqual(await listed(page), ['alpha', 'beta', 'New project…', 'Clone from URL…']);
  await page.getByLabel('Task', { exact: true }).fill('plan the beds');
  await picker(page).selectOption({ label: 'New project…' });
  await page.getByLabel('Name', { exact: true }).fill('garden-planner');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('dialog', { name: 'Create new project' }).waitFor({ state: 'detached' });
  assert.equal(await named(page), 'garden-planner');
  assert.deepEqual(await listed(page), ['alpha', 'beta', 'garden-planner', 'New project…', 'Clone from URL…']);
  assert.equal(await page.getByLabel('Task', { exact: true }).inputValue(), 'plan the beds');
  assert.deepEqual(await start(page), ['nw']);
});

test("a chat's new project, hidden by the filter, is the one New task names and starts in", { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.getByRole('button', { name: 'New project…' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await picker(page).waitFor();
  assert.equal(await named(page), 'garden-planner');
  assert.deepEqual(await start(page), ['nw']);
});

test("a chat's project made on pc starts there, though this Mac's copy had the last task", { timeout: 90_000 }, async (t) => {
  const page = await open(t, { __old: 'here' });
  await page.getByRole('button', { name: 'New project…' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await picker(page).waitFor();
  assert.equal(await named(page), 'garden-planner');
  assert.deepEqual(await start(page), ['nw']);
});

test("a chat's project made on pc is the one it starts in, though pc has an older one of that name", { timeout: 90_000 }, async (t) => {
  const page = await open(t, { __old: 'here', __older: true });
  await page.getByRole('button', { name: 'New project…' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await picker(page).waitFor();
  assert.deepEqual(await start(page), ['nw']);
});

test("a project made on this Mac from New task starts here, though pc's copy had the last task", { timeout: 90_000 }, async (t) => {
  const page = await open(t, { __old: 'pc' });
  await page.getByRole('button', { name: 'Quick capture' }).click();
  await picker(page).selectOption({ label: 'New project…' });
  await page.getByLabel('Name', { exact: true }).fill('garden-planner');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('dialog', { name: 'Create new project' }).waitFor({ state: 'detached' });
  assert.equal(await named(page), 'garden-planner');
  assert.deepEqual(await start(page), ['nw']);
});

/** Whether the keys are in New task's box, or in Add a project's, after each press. */
async function tabbed(page, key, times) {
  const at = new Set();
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    at.add(await page.evaluate(() => (document.activeElement.closest('.launch-dialog') ? 'New task' : document.activeElement.closest('.add-project') ? 'Add a project' : 'neither')));
  }
  return [...at];
}

test('Tab and ⇧Tab stay in Add a project while it is over New task, which has them back after', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.getByRole('button', { name: 'Quick capture' }).click();
  await picker(page).selectOption({ label: 'New project…' });
  await page.getByLabel('Name', { exact: true }).focus();
  assert.deepEqual(await tabbed(page, 'Shift+Tab', 12), ['Add a project']);
  assert.deepEqual(await tabbed(page, 'Tab', 12), ['Add a project']);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Create new project' }).waitFor({ state: 'detached' });
  await page.getByLabel('Task', { exact: true }).focus();
  assert.deepEqual(await tabbed(page, 'Shift+Tab', 3), ['New task']);
});

test("while the project is being made, the keys can't start the task behind it", { timeout: 90_000 }, async (t) => {
  const page = await open(t, { __slow: true });
  await page.getByRole('button', { name: 'Quick capture' }).click();
  await picker(page).selectOption({ label: 'New project…' });
  await page.getByLabel('Name', { exact: true }).fill('garden-planner');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  assert.ok(!(await tabbed(page, 'Shift+Tab', 12)).includes('New task'));
});

test("opened with ⌘O over New task, it keeps the keys too, and New task has them back after", { timeout: 90_000 }, async (t) => {
  const page = await open(t, { __slow: true });
  await page.getByRole('button', { name: 'Quick capture' }).click();
  await page.evaluate(() => window.app.openAddProject('create'));
  await page.getByLabel('Name', { exact: true }).fill('garden-planner');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  assert.ok(!(await tabbed(page, 'Shift+Tab', 12)).includes('New task'));
  // Another ⌘O takes its place, and New task waits for that one.
  await page.evaluate(() => window.app.openAddProject('create'));
  assert.deepEqual(await tabbed(page, 'Shift+Tab', 12), ['Add a project']);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Create new project' }).waitFor({ state: 'detached' });
  await page.getByLabel('Task', { exact: true }).focus();
  assert.deepEqual(await tabbed(page, 'Shift+Tab', 3), ['New task']);
});
