// A thread turned into a workspace and its plan kept beside it, with real
// keys in a real browser: what's typed must keep the focus and land in the
// saved prefs. The parts are the app's own, on a made-up project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { WorkspaceBar } from "${src}components/WorkspaceBar.tsx";
import { InspectorWorkspace } from "${src}components/WorkspacePlan.tsx";
import { WorkspaceDialogs } from "${src}components/WorkspaceDialogs.tsx";
import { WorkspaceView } from "${src}components/Workspace.tsx";
import { HomeProjects, RecentWorkspaces } from "${src}components/HomeWorkspaces.tsx";
import { setState, useAppState } from "${src}nebula/store.ts";
const project = (id, name, repo_path) => ({ id, name, repo_path, sort_order: 0 });
const tree = (id, project_id) => ({ id, project_id, path: "/r/" + id, branch: "main", is_main: true, sort_order: 0 });
const agent = (id, worktree_id, name, at) => ({ id, worktree_id, name, kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: id, cloud_session_id: null, issue_url: null, custom_harness: null, status_changed_at: at, model: null, effort: null, role: "worker", sort_order: 0, recent_prompts: [{ text: "Do " + name, submitted_at: at }] });
setState({
  loaded: true,
  view: "sessions",
  projects: { p1: project("p1", "shop", "/r/shop"), p2: project("p2", "shop", "/r/shop") },
  worktrees: { w1: tree("w1", "p1"), w2: tree("w2", "p2") },
  agents: { a1: agent("a1", "w1", "Cart sync", 3000), a2: agent("a2", "w1", "Checkout page", 2000), far: agent("far", "w2", "On pc", 1000) },
  machineOf: { p2: "pc", w2: "pc", far: "pc" },
  hubs: { pc: { url: "", state: "connected", since: null, reason: null, loaded: true } },
  selectedProject: "p1",
  selectedSession: { Agent: "a1" },
});
window.put = (change) => setState(change);
function App() {
  const s = useAppState();
  const open = s.agents[s.selectedSession.Agent];
  if (s.view === "workspace") return <><WorkspaceView /><WorkspaceDialogs /></>;
  return <><main aria-label="Thread"><h1>{open.name}</h1><WorkspaceBar agent={open} /><InspectorWorkspace agent={open} /></main>
    <aside aria-label="Home" className="home-below"><RecentWorkspaces /><HomeProjects /></aside><WorkspaceDialogs /></>;
}
createRoot(document.getElementById("root")).render(<App />);
`;

const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('observatory.prefs') ?? '{}').workspaces ?? []);

/** A workspace made from the open thread, with the other one ticked. */
async function openMade(t) {
  const { page, ready } = await openPage(t, PAGE);
  const start = page.getByRole('button', { name: 'Add to a workspace…' });
  await ready(start);
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'New workspace' });
  await dialog.waitFor();
  return { page, dialog };
}

test('a thread becomes a workspace with others of its project, on its own machine, and its plan is saved as you type it', { timeout: 90_000 }, async (t) => {
  const { page, dialog } = await openMade(t);
  // Named by the thread, ready to type over; pc's copy of the project isn't offered.
  assert.equal(await dialog.getByRole('textbox', { name: 'Name' }).inputValue(), 'Cart sync');
  assert.equal(await dialog.getByRole('checkbox').count(), 2);
  assert.equal(await dialog.getByText('On pc').count(), 0);
  await page.keyboard.type('Sale');
  await dialog.getByRole('checkbox', { name: 'Checkout page' }).check();
  await page.keyboard.press('Tab');
  await dialog.getByRole('button', { name: 'Create' }).click();

  const plan = page.getByRole('region', { name: "Sale's plan" });
  await plan.waitFor();
  const add = plan.getByRole('textbox', { name: 'Add a step to the plan' });
  await add.focus();
  await page.keyboard.type('Freeze prices');
  await plan.getByRole('checkbox', { name: "It's about this thread" }).check();
  await add.focus();
  await page.keyboard.press('Enter');
  await plan.getByRole('button', { name: 'Freeze prices', exact: true }).waitFor();
  assert.equal(await add.inputValue(), '');
  assert.ok(await add.evaluate((el) => el === document.activeElement), 'the box lost the focus');
  await page.keyboard.type('Tell support');
  await page.keyboard.press('Enter');
  await plan.getByRole('checkbox', { name: 'Tell support' }).check();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('observatory.prefs')).workspaces[0].plan[1]?.done);

  const [w] = await saved(page);
  assert.deepEqual([w.name, w.machine, w.repo, w.threads], ['Sale', null, '/r/shop', ['a1', 'a2']]);
  assert.deepEqual(w.plan.map(({ text, done, threads }) => ({ text, done, threads })), [
    { text: 'Freeze prices', done: undefined, threads: ['a1'] },
    { text: 'Tell support', done: true, threads: undefined },
  ]);

  // The bar goes to the other thread, and the plan comes along.
  await page.getByRole('navigation', { name: 'Workspace: Sale' }).getByRole('button', { name: 'Checkout page' }).click();
  await page.getByRole('heading', { name: 'Checkout page' }).waitFor();
  await plan.getByRole('button', { name: 'Cart sync' }).click();
  await page.getByRole('heading', { name: 'Cart sync' }).waitFor();

  // Esc while rewording a step keeps the old words, and its place.
  const step = plan.getByRole('button', { name: 'Freeze prices', exact: true });
  await step.click();
  await page.keyboard.type(' now');
  await page.keyboard.press('Escape');
  await step.waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Freeze prices');
});

test('ungrouping from its page leaves the threads, and Home has them under the project again', { timeout: 90_000 }, async (t) => {
  const { page, dialog } = await openMade(t);
  await dialog.getByRole('button', { name: 'Create' }).click();
  const home = page.getByRole('complementary', { name: 'Home' });
  const row = home.getByRole('button', { name: /shop.*1 workspace · 3 threads/ });
  await row.click();
  await home.locator('.ws-project-in').getByRole('button', { name: 'Cart sync 1 thread' }).click();

  await page.getByRole('heading', { name: 'Cart sync', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'Workspace actions' }).click();
  await page.getByRole('menuitem', { name: 'Ungroup…' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Ungroup' }).click();
  await home.getByText('Keep threads that go together in one place').waitFor();
  assert.deepEqual(await saved(page), []);
  await home.getByRole('button', { name: /shop.*3 threads/ }).click();
  assert.equal(await home.locator('.side-row').count(), 3);
});

test('a quick chat can start a project plan without moving or sharing the chat', { timeout: 90_000 }, async (t) => {
  const chat = PAGE.replace('projects: { p1:', 'projects: { chats: project("chats", "Chats", "/home/demo/.local/share/observatory/chats"), p1:')
    .replace('worktrees: { w1:', 'worktrees: { chat: tree("chat", "chats"), w1:')
    .replace('agent("a1", "w1"', 'agent("a1", "chat"');
  const { page, ready } = await openPage(t, chat);
  const start = page.getByRole('button', { name: 'Add to a workspace…' });
  await ready(start);
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'New workspace' });
  await dialog.getByText(/It stays in Chats/).waitFor();
  assert.equal(await dialog.getByText('On pc').count(), 0);
  await dialog.getByRole('checkbox', { name: 'Checkout page' }).check();
  await dialog.getByRole('button', { name: 'Create' }).click();
  await page.locator('.ws-bar').waitFor();
  const [workspace] = await saved(page);
  assert.equal(workspace.repo, '/r/shop');
  assert.equal(workspace.machine, null);
  assert.deepEqual(workspace.threads, ['a1', 'a2']);
});

test('Home updates plan steps without leaving the conversation and only loads the chosen site', { timeout: 90_000 }, async (t) => {
  const fixture = PAGE.replace('loaded: true,', `loaded: true,
    prefs: { workspaces: [
      {id: 'one', repo: '/r/shop', machine: null, name: 'Cart', threads: ['a1'], at: 2,
        plan: [{id: 'first', text: 'Check totals'}], items: [{kind: 'site', url: 'http://localhost:5173/'}]},
      {id: 'two', repo: '/r/shop', machine: null, name: 'Shipping', threads: ['a2'], at: 1,
        plan: [], items: [{kind: 'site', url: 'http://localhost:5174/'}]}
    ] },`);
  const { page, ready } = await openPage(t, fixture);
  const home = page.getByRole('complementary', { name: 'Home' });
  const cart = home.getByRole('article', { name: 'Cart' });
  const steps = cart.getByRole('button', { name: 'Show steps and threads in Cart' });
  await ready(steps);
  await steps.click();
  await cart.getByRole('checkbox', { name: 'Check totals' }).check();
  await cart.getByText('Plan complete').waitFor();
  assert.equal(await cart.getByRole('progressbar').getAttribute('aria-valuenow'), '1');
  assert.equal(await page.getByRole('heading', { name: 'Cart sync' }).count(), 1);
  assert.equal(await home.locator('iframe').count(), 0);
  await cart.getByRole('button', { name: /Preview site/ }).click();
  const preview = home.locator('iframe');
  await preview.waitFor({ state: 'attached' });
  assert.equal(await preview.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await preview.getAttribute('referrerpolicy'), 'no-referrer');
  await cart.getByRole('button', { name: 'Enlarge' }).click();
  await cart.getByRole('button', { name: 'Shrink' }).click();
  await home.getByRole('article', { name: 'Shipping' }).getByRole('button', { name: /Preview site/ }).click();
  assert.equal(await preview.count(), 1);
  assert.match(await preview.getAttribute('title'), /5174/);
  await home.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await preview.count(), 0);
});

test("a plan shared with an agent says whose turn it is, and your answer hands it on", { timeout: 90_000 }, async (t) => {
  const { page, dialog } = await openMade(t);
  await dialog.getByRole('button', { name: 'Create' }).click();
  const plan = page.getByRole('region', { name: "Cart sync's plan" });
  await plan.waitFor();
  const add = plan.getByRole('textbox', { name: 'Add a step to the plan' });
  await add.fill('Agree the limit');
  await add.press('Enter');
  await plan.getByRole('button', { name: 'Agree the limit', exact: true }).waitFor();
  // A list that's all yours stays plain.
  assert.equal(await plan.getByText('Your turn').count(), 0);
  await add.fill('Write the tests');
  await plan.getByRole('combobox', { name: 'Whose step' }).selectOption('Agent');
  await add.press('Enter');

  const now = plan.locator('[aria-current=step]');
  await now.getByText('Your turn').waitFor();
  await now.getByRole('textbox', { name: 'Anything to add?' }).fill('30 seconds');
  await now.getByRole('button', { name: 'Done' }).click();
  await now.getByText('Agent: ready to send').waitFor();
  await plan.getByText('30 seconds').waitFor();
  // Its own threads can take it, and the project's that are in no workspace.
  assert.equal(await now.getByRole('combobox', { name: 'Send to' }).locator('option').count(), 3);
  await now.getByRole('button', { name: 'Send' }).waitFor();
  const [w] = await saved(page);
  assert.deepEqual(w.plan.map(({ text, owner, done, note }) => ({ text, owner, done, note })), [
    { text: 'Agree the limit', owner: undefined, done: true, note: '30 seconds' },
    { text: 'Write the tests', owner: 'work', done: undefined, note: undefined },
  ]);
});

test("a turn that stopped without reporting is yours to look at, and its steps can be sent again", { timeout: 90_000 }, async (t) => {
  const { page, dialog } = await openMade(t);
  await dialog.getByRole('button', { name: 'Create' }).click();
  const plan = page.getByRole('region', { name: "Cart sync's plan" });
  await plan.waitFor();
  const [w] = await saved(page);
  const out = { ...w, plan: [{ id: 's1', text: 'Write the tests', owner: 'work', thread: 'a1' }], run: { thread: 'a1', token: 'tok', from: 0, ids: ['s1'], at: 1000 } };
  await page.evaluate((workspaces) => {
    localStorage.setItem('observatory.prefs', JSON.stringify({ workspaces }));
    window.put({ link: { state: 'connected' }, prefs: { workspaces } });
  }, [out]);
  const now = plan.locator('[aria-current=step]');
  await now.getByText('You: look at it').waitFor();
  assert.equal(await now.getByRole('combobox', { name: 'Send to' }).count(), 0);
  await now.getByRole('button', { name: 'Send again…' }).click();
  await now.getByRole('combobox', { name: 'Send to' }).waitFor();
  assert.equal((await saved(page))[0].run, undefined);
});
