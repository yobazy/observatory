// The band's offer (S187): which view a thread's facts name, and, in a real
// browser, that it opens on a click alone and moves nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doingIn, offerOf, shownOffer } from '../src/nebula/viewOffer.ts';
import { openPage, pause, src } from './support/page.mjs';

const step = (tool, target, ok = true) => ({ tool, target, ok });
const you = (n) => ({ n, kind: 'you', text: 'go' });
const steps = (n, ...s) => ({ n, kind: 'steps', text: '', steps: s });
const facts = (f) => ({ status: 'running', doing: null, files: 0, ahead: false, pr: null, serving: false, ...f });
const kind = (f) => offerOf(facts(f))?.kind ?? null;

test('what a turn is on is the last of its steps that says so', () => {
  const on = (...s) => doingIn([you(1), steps(2, ...s)], ['5173']);
  assert.deepEqual(on(step('Read', '/r/src/a.ts'), step('Grep', 'x')), { on: 'file', path: '/r/src/a.ts' });
  // Reading between edits doesn't change it.
  assert.deepEqual(on(step('Edit', '/r/a.ts'), step('Read', '/r/b.ts'), step('Bash', 'npm test')), { on: 'changes' });
  assert.deepEqual(on(step('Edit', '/r/a.ts'), step('Bash', 'npm run dev', null)), { on: 'preview' });
  assert.deepEqual(on(step('Bash', 'curl -s http://localhost:5173/cart')), { on: 'preview', port: '5173' });
  assert.deepEqual(on(step('mcp__playwright__browser_click', '')), { on: 'preview' });
  assert.equal(on(step('Bash', 'curl http://localhost:51730/'), step('Bash', 'npm run device-check')), null);
  assert.deepEqual(on(step('Edit', '/r/a.ts'), step('Bash', 'cd /r && gh pr checks 42 --watch', null)), { on: 'pr', number: 42 });
  assert.deepEqual(on(step('Bash', 'gh pr view https://github.com/acme/shop/pull/7 --json state')), { on: 'pr', number: 7 });
  assert.deepEqual(on(step('Bash', 'cd /r\nPORT=1 npx vite --port 1')), { on: 'preview' });
  // Named, not run; or built, not served.
  for (const c of ['grep vite package.json', 'vite build', 'npx vite build', 'echo "gh pr view"', 'git commit -m "npm start"']) assert.equal(on(step('Bash', c)), null, c);
  // One that failed says nothing.
  assert.equal(on(step('Edit', '/r/a.ts', false)), null);
  // Nor does an earlier turn.
  assert.equal(doingIn([steps(1, step('Edit', '/r/a.ts')), you(2)], []), null);
  assert.equal(doingIn([], []), null);
});

test('each thing a thread does has its view offered', () => {
  assert.equal(kind({ doing: { on: 'changes' }, pr: 4, serving: true }), 'changes');
  assert.equal(kind({ doing: { on: 'preview' }, serving: true, pr: 4 }), 'preview');
  assert.equal(kind({ doing: { on: 'pr' }, pr: 4, serving: true }), 'pr');
  assert.deepEqual(offerOf(facts({ doing: { on: 'file', path: '/r/src/a.ts' }, pr: 4 })), { kind: 'file', label: 'a.ts', why: "It's reading a.ts.", act: 'Open the file', path: '/r/src/a.ts' });
  // Done, or at a prompt: what it left for you, whatever its last steps were.
  for (const status of ['finished', 'needs_feedback']) {
    assert.equal(kind({ status, doing: { on: 'file', path: 'x' }, pr: 4, serving: true }), 'pr');
    assert.equal(kind({ status, files: 2, serving: true, pr: 4 }), 'preview');
    assert.equal(kind({ status, files: 2, pr: 4 }), 'changes');
    assert.equal(kind({ status, ahead: true }), 'changes');
  }
  // Another pull request isn't its own, and the server it's on is the one named.
  assert.equal(kind({ doing: { on: 'pr', number: 9 }, pr: 4, files: 1 }), 'changes');
  assert.equal(offerOf(facts({ doing: { on: 'preview', port: '5173' }, serving: true })).port, '5173');
  // A shared checkout's changes aren't said to be its own.
  assert.equal(offerOf(facts({ status: 'fresh', files: 2 })).why, 'Its checkout has uncommitted changes.');
  // Nothing there to open: nothing offered.
  assert.equal(kind({}), null);
  assert.equal(kind({ doing: { on: 'preview' } }), null);
  assert.equal(kind({ doing: { on: 'pr' } }), null);
});

test('what it says holds still while you use it, but never for another thread', () => {
  const [a, b] = [offerOf(facts({ files: 1 })), offerOf(facts({ pr: 4 }))];
  assert.equal(shownOffer({ thread: 't', offer: a }, 't', b, true), a);
  assert.equal(shownOffer({ thread: 't', offer: a }, 't', b, false), b);
  assert.equal(shownOffer({ thread: 'other', offer: a }, 't', b, true), b);
  assert.equal(shownOffer(null, 't', b, true), b);
  assert.equal(shownOffer({ thread: 't', offer: null }, 't', b, true), b);
});

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { createElement as h } from "react";
import { ThreadBand } from "${src}components/ThreadBand.tsx";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
import { getInspector, setInspector } from "${src}nebula/inspectorStore.ts";
import { useTranscriptRead } from "${src}components/reader/useTranscript.ts";
import { standIn } from "${src}nebula/pane.ts";
import { noteDoing } from "${src}nebula/viewOfferStore.ts";
import { foldPr } from "${src}nebula/prFold.ts";
const agent = { id: "a", worktree_id: "w", name: "Cart", kind: "claude", status: "running", archived: false, archived_at: 0, alive: true, unseen: false, session_id: "s", claude_session_id: "s", status_changed_at: 1000, model: null, effort: null, recent_prompts: [] };
setState({ loaded: true, agents: { a: agent }, projects: { p: { id: "p", name: "shop", repo_path: "/r/shop" } }, worktrees: { w: { id: "w", project_id: "p", branch: "fix-cart", path: "/r/w", is_main: false } }, selectedSession: { Agent: "a" } });
const pr = foldPr({ number: 42, url: "https://github.com/acme/shop/pull/42", title: "Fix", state: "OPEN", headRefName: "fix-cart", baseRefName: "main", statusCheckRollup: [] });
let n = 1;
const turn = (...steps) => noteDoing("a", [{ n: 1, kind: "you", text: "go" }, { n: ++n, kind: "steps", text: "", steps }]);
window.app = {
  getInspector, setInspector,
  edits: () => turn({ tool: "Edit", target: "/r/w/a.ts", ok: true }),
  reads: () => turn({ tool: "Read", target: "/r/w/src/a-file-with-a-very-long-name-indeed.ts", ok: true }),
  waits: () => { setState({ prs: { w: { kind: "found", at: Date.now(), branch: "fix-cart", pr } } }); turn({ tool: "Bash", target: "gh pr checks 42 --watch", ok: null }); },
};
const log = (...steps) => standIn("a", { dropped: 0, entries: [{ n: 1, kind: "you", text: "go" }, { n: 2, kind: "steps", text: "", steps }] });
Object.assign(window.app, {
  getState,
  read: () => { log({ tool: "Edit", target: "/r/w/a.ts", ok: true }); setState({ reading: 2 }); },
  leaveOne: () => setState({ reading: 1 }),
  leave: () => setState({ reading: 0 }),
  serve: () => { setState({ agentUrls: { a: [{ url: "http://localhost:4000/", live: true }, { url: "http://localhost:5173/", live: true }] } }); turn({ tool: "Bash", target: "curl http://localhost:5173/", ok: true }); },
});
function Log() { useTranscriptRead(useAppState().agents.a); return null; }
function Page() {
  const s = useAppState();
  const logs = Array.from({ length: s.reading ?? 0 }, (_, i) => h(Log, { key: i }));
  return h("div", { className: "app", style: { display: "block" } }, h(ThreadBand, { agent: s.agents.a, canRead: true, shown: { read: true, terminal: false }, onRead() {}, onTerminal() {}, onSplit() {} }), h("textarea", { id: "box" }), h("div", { id: "scroll", style: { height: 200, overflow: "auto" } }, h("div", { style: { height: 3000 } })), logs);
}
createRoot(document.getElementById("root")).render(h(Page));
`;

test('in the band it moves nothing, waits while you type, and opens only on a click', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.insp-toggle'));
  const say = (what) => page.evaluate((w) => window.app[w](), what);
  const offer = page.locator('.view-offer-btn');
  const reads = async (re) => {
    await page.waitForFunction((r) => new RegExp(r).test(document.querySelector('.view-offer-btn')?.getAttribute('aria-label') ?? ''), re.source, { timeout: 4000 });
  };
  const places = () => page.evaluate(() => [...document.querySelectorAll('.band-tab, .insp-toggle, .band-split, .pane-title, .pane-actions, .view-offer')].map((e) => { const r = e.getBoundingClientRect(); return [e.className, r.x, r.y, r.width, r.height].join(' '); }));
  for (const width of [1400, 1000, 800, 520]) {
    await page.setViewportSize({ width, height: 700 });
    await say('edits');
    await reads(/^Changes/);
    const was = await places();
    assert.ok(was.length >= 6);
    // Its words show where there's room for them.
    assert.equal(await page.locator('.view-offer-word').isVisible(), width === 1400);
    // Laid out as the app has it: Read, Terminal and Files in one row.
    assert.equal(await page.evaluate(() => new Set([...document.querySelectorAll('.band-tab')].map((e) => e.getBoundingClientRect().y)).size), 1);
    await say('reads');
    await reads(/^a-file/);
    assert.deepEqual(await places(), was);
    await say('waits');
    await reads(/^PR #42/);
    assert.deepEqual(await places(), was);
    assert.equal(await page.evaluate(() => window.app.getInspector().open), false);
  }
  await page.setViewportSize({ width: 1400, height: 700 });
  // Typing: it waits, and your box keeps the keyboard.
  await page.locator('#box').focus();
  await page.keyboard.type('he');
  await say('edits');
  await page.keyboard.type('llo');
  assert.match(await offer.getAttribute('aria-label'), /^PR #42/);
  assert.equal(await page.evaluate(() => document.activeElement.id + document.activeElement.value), 'boxhello');
  await reads(/^Changes/);
  // Pointed at: what you read is what a click opens.
  await offer.hover();
  await say('waits');
  // Longer than it waits once you stop (STILL_MS, viewOffer.ts): nothing changes.
  await pause(page, 1800);
  assert.match(await offer.getAttribute('aria-label'), /^Changes/);
  await offer.click();
  assert.deepEqual(await page.evaluate(() => [window.app.getInspector().open, window.app.getInspector().tab]), [true, 'changes']);
  // A tab you picked yourself stays picked.
  await page.evaluate(() => window.app.setInspector({ tab: 'plan' }));
  await page.mouse.move(600, 500);
  await reads(/^PR #42/);
  assert.equal(await page.evaluate(() => window.app.getInspector().tab), 'plan');
  // Scrolling: it waits too.
  await page.locator('#scroll').hover();
  await page.mouse.wheel(0, 200);
  await page.waitForFunction(() => document.getElementById('scroll').scrollTop > 0);
  await say('edits');
  // Still scrolling, a moment on: nothing changes yet.
  await pause(page, 300);
  await page.mouse.wheel(0, 200);
  assert.match(await offer.getAttribute('aria-label'), /^PR #42/);
  await reads(/^Changes/);
});

test('it goes by the log only while something reads it', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.insp-toggle'));
  const offer = page.locator('.view-offer-btn');
  await page.evaluate(() => window.app.read());
  await offer.waitFor();
  assert.match(await offer.getAttribute('title'), /^It's editing files\. Show the changes$/);
  // Two cards read it, and one closes.
  await page.evaluate(() => window.app.leaveOne());
  // Long enough for it to go, which it doesn't.
  await pause(page, 200);
  assert.equal(await offer.count(), 1);
  await page.evaluate(() => window.app.leave());
  await offer.waitFor({ state: 'detached' });
});

test('a click opens what it says: the file, or the server named', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.insp-toggle'));
  const offer = page.locator('.view-offer-btn');
  const open = () => page.evaluate(() => { const p = window.app.getState().preview; return p && JSON.stringify(p.files[p.active]); });
  await page.evaluate(() => window.app.reads());
  await offer.click();
  await page.waitForFunction(() => window.app.getState().preview);
  assert.match(await open(), /\/r\/w\/src\/a-file-with-a-very-long-name-indeed\.ts/);
  await page.mouse.move(600, 500);
  await page.evaluate(() => window.app.serve());
  await page.waitForFunction(() => /^Preview/.test(document.querySelector('.view-offer-btn')?.getAttribute('aria-label')), null, { timeout: 4000 });
  await offer.click();
  await page.waitForFunction(() => /5173/.test(JSON.stringify(window.app.getState().preview)));
  assert.match(await open(), /localhost:5173/);
});
