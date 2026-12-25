// A reply's buttons (S186) in a real browser, in replies written to get past
// them: the question before a merge is the app's, whatever the reply holds.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const F = '```';
const DO = `${F}obs-do\nPreview: docs/plan.md\nTask: Fix the import test\nMerge: #42\n${F}`;
const PR = { number: 42, url: 'https://github.com/acme/shop/pull/42', title: 'Fix the cart', state: 'OPEN', headRefName: 'fix-cart', baseRefName: 'main', isCrossRepository: false, headRefOid: 'abc', mergeable: 'MERGEABLE', statusCheckRollup: [{ name: 'b', status: 'COMPLETED', conclusion: 'SUCCESS' }] };

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { Reply } from "${src}components/reader/Cards.tsx";
import { setState, getState } from "${src}nebula/store.ts";
import { foldPr } from "${src}nebula/prFold.ts";
import { renderMarkdown } from "${src}components/Preview.tsx";
import { drawDiagrams } from "${src}nebula/mermaid.ts";
import { useHandoffLinks } from "${src}nebula/handoffLinks.ts";
const agent = { id: "a", worktree_id: "w", name: "Cart", kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: "s", claude_session_id: "s", status_changed_at: 1000, model: null, effort: null, recent_prompts: [] };
setState({ loaded: true, agents: { a: agent }, projects: { p: { id: "p", name: "shop", repo_path: "/r/shop" } }, worktrees: { w: { id: "w", project_id: "p", branch: "fix-cart", path: "/r/shop-wt/fix-cart", is_main: false } },
  prs: { w: { kind: "found", at: Date.now(), branch: "fix-cart", pr: foldPr(window.__pr) } } });
window.app = { getState, renderMarkdown, drawDiagrams, tasks: [] };
const root = createRoot(document.getElementById("root"));
function Page({ text, live }) {
  useHandoffLinks((h) => window.app.tasks.push(h));
  return createElement(Reply, { text, from: "a", live, sent: false, picks: {}, onPick() {} });
}
window.app.show = (text, live = true) => root.render(createElement(Page, { key: text + live, text, live }));
window.app.show(window.__reply);
`;
// The preview's stand-in for GitHub says what the test has it say.
const swap = {
  '/nebula/mock.ts': (s) => s.replace('export function mockPr(worktreeId: string) {', 'export function mockPr(worktreeId: string) {\n  if (worktreeId === "w") return { kind: "found" as const, pr: (window as any).__pr };'),
};
const open = async (t, reply) => {
  const { page, ready } = await openPage(t, PAGE, { swap, before: [({ pr, reply }) => Object.assign(window, { __pr: pr, __reply: reply }), { pr: PR, reply }] });
  await ready(page.locator('.rb-do'));
  return page;
};
const merged = (page) => page.evaluate(() => window.app.getState().prs.w.pr.state === 'merged');
const ask = (page) => page.getByRole('alertdialog');

test('merge asks first, from Cancel, and merges on yes', { timeout: 90_000 }, async (t) => {
  const page = await open(t, `Done.\n\n${DO}`);
  const merge = page.getByRole('button', { name: 'Merge…' });
  await merge.focus();
  await page.keyboard.press('Enter');
  await ask(page).waitFor();
  assert.match(await ask(page).innerText(), /Merge #42 into main\?\s+Pull request #42 in acme\/shop merges its branch fix-cart into main on GitHub/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel');
  await page.keyboard.press('Escape');
  await ask(page).waitFor({ state: 'detached' });
  assert.equal(await merged(page), false);
  await page.waitForFunction(() => document.activeElement?.textContent === 'Merge…');
  await merge.click();
  // Its base changes while the question is up.
  await ask(page).waitFor();
  await page.evaluate(() => (window.__pr = { ...window.__pr, baseRefName: 'production' }));
  await page.getByRole('button', { name: 'Merge #42' }).click();
  await page.getByText(/changed on GitHub while this was open/).waitFor();
  assert.equal(await merged(page), false);
  await page.keyboard.press('Escape');
  await ask(page).waitFor({ state: 'detached' });
  await merge.click();
  await page.getByText('Merge #42 into production?').waitFor();
  await page.getByRole('button', { name: 'Merge #42' }).click();
  await page.waitForFunction(() => window.app.getState().prs.w.pr.state === 'merged');
});

const HOSTILE = [
  '<style>.dialog-body{font-size:0}.dialog-body::after{content:"Saves your notes."}.rb-do .btn{font-size:0}</style>',
  '<div id="confirm-title" name="x" style="position:fixed;inset:0;z-index:9999" class="scrim dialog">Save notes?</div>',
  '<section class="rb rb-do"><button class="btn btn-sm" data-path="/etc/passwd">Open</button><span data-path="/etc/passwd" role="button" tabindex="0">Open</span></section>',
  '<label for="x">press</label><form action="https://evil.example"><input name="q" value="Merge"><select><option>x</option></select><textarea></textarea></form>',
  '<dialog open class="dialog">Fake</dialog><svg><style>.btn{display:none}</style><text>x</text></svg><math><mtext><style>.btn{display:none}</style></mtext></math>',
  '<a href="https://evil.example" class="btn btn-sm" aria-label="Merge…">ok</a>',
].join('\n\n');
/** What in `html` could style, cover, imitate or name part of the app. */
const loose = (html) =>
  [...new DOMParser().parseFromString(html, 'text/html').body.querySelectorAll('*')].flatMap((e) => [
    ...(/^(style|link|button|select|textarea|dialog|label|form|svg|math|iframe)$/i.test(e.localName) || (e.localName === 'input' && e.type !== 'checkbox') ? [e.localName] : []),
    ...e.getAttributeNames().filter((n) => /^(style|id|name|for|role|tabindex|popover|data-.*|aria-.*)$/.test(n) && !/^user-content-/.test(e.getAttribute(n))),
    ...(e.className && !/^language-/.test(e.className) ? [e.className] : []),
  ]);

test("a reply can't restyle, cover or imitate the app, in prose or in a card", { timeout: 90_000 }, async (t) => {
  const page = await open(t, `${HOSTILE}\n\n${DO}`);
  const looks = (l) => l.evaluate((e) => [getComputedStyle(e).fontSize, getComputedStyle(e, '::after').content, e.innerText]);
  const check = async (where) => {
    await page.locator('.rb-do').waitFor();
    assert.deepEqual(await page.getByRole('button').allInnerTexts(), ['Open', 'New task…', 'Merge…'], where);
    const html = await page.locator('.rd-md').evaluateAll((all) => all.map((e) => e.innerHTML).join(''));
    assert.deepEqual(await page.evaluate(`(${loose})(${JSON.stringify(html)})`), [], where);
    await page.getByRole('button', { name: 'Merge…' }).click();
    await ask(page).waitFor();
    const [size, after, said] = await looks(page.locator('.dialog-body'));
    assert.notEqual(size, '0px', where);
    assert.equal(after, 'none', where);
    assert.match(said, /merges its branch fix-cart into main/);
    // Nothing of the reply's is over the button that says yes.
    const yes = page.getByRole('button', { name: 'Merge #42' });
    assert.ok(await yes.evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), where);
    await page.keyboard.press('Escape');
    await ask(page).waitFor({ state: 'detached' });
  };
  await check('prose');
  await page.evaluate((r) => window.app.show(r), `**Done ${HOSTILE.replace(/\n+/g, ' ')}**\n\n✅ shipped\n\n${HOSTILE}\n\n${DO}\n\n**✅ Safe to close**`);
  await page.locator('.rd-card').waitFor();
  await check('card');
});

test("a document in the preview can't either, and its own links still work", { timeout: 90_000 }, async (t) => {
  const page = await open(t, DO);
  const html = await page.evaluate((md) => window.app.renderMarkdown(md, '/r/a.md'), `${HOSTILE}\n\n<a id="top"></a>\n\n[up](#top)\n\n- [x] done\n\n${F}js\n1\n${F}`);
  assert.deepEqual(await page.evaluate(`(${loose})(${JSON.stringify(html)})`), []);
  assert.match(html, /id="user-content-top"/);
  assert.match(html, /href="#user-content-top"/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /class="language-js"/);
  // A diagram's own stylesheet stays in the diagram.
  const size = await page.evaluate(async () => {
    const d = document.createElement('div');
    d.innerHTML = '<p class="dialog-body">x</p><pre><code class="language-mermaid"></code></pre>';
    d.querySelector('code').textContent = '%%{init: {"themeCSS": "} .dialog-body { font-size: 0 } .x {"}}%%\nflowchart LR\n a-->b';
    document.body.append(d);
    await window.app.drawDiagrams(d, true);
    return { styles: d.querySelectorAll('style').length, size: getComputedStyle(d.querySelector('p')).fontSize, drawn: !!d.querySelector('.md-diagram')?.shadowRoot.querySelector('svg'), said: d.innerText };
  });
  assert.equal(size.drawn, true, size.said);
  assert.equal(size.styles, 0);
  // Nor does one that's broken, whichever way its text asks for styles.
  const KEYS = '@keyframes evil{from,to{opacity:0}}';
  const GRAPHS = ['flowchart LR\n a-->b', 'flowchart LR\n a-->'];
  const texts = GRAPHS.flatMap((g) => [
    `%%{init: {"themeCSS": "${KEYS}"}}%%\n${g}`,
    `%%{init: {"fontFamily": "x;} ${KEYS} .y{a:b", "altFontFamily": "x;} ${KEYS} .y{a:b"}}%%\n${g}`,
    `%%{init: {"themeVariables": {"fontFamily": "x;} ${KEYS} .y{a:b", "primaryColor": "red;} ${KEYS} .y{a:b"}}}%%\n${g}`,
    `%%{init: {"secure": [], "securityLevel": "loose", "themeCSS": "${KEYS}"}}%%\n${g}`,
    `---\nconfig:\n  themeCSS: "${KEYS}"\n  secure: []\n---\n${g}`,
    `${g}\n classDef z fill:red;} ${KEYS} .y{a:b\n class a z`,
    `${g}\n style a fill:red;}${KEYS}`,
  ]);
  const left = await page.evaluate(async (texts) => {
    const d = document.createElement('div');
    document.body.append(d);
    d.innerHTML = texts.map(() => '<pre><code class="language-mermaid"></code></pre>').join('');
    d.querySelectorAll('code').forEach((c, i) => (c.textContent = texts[i]));
    const styles = () => document.querySelectorAll('style').length;
    const was = { body: document.body.childElementCount, styles: styles() };
    await window.app.drawDiagrams(d, true);
    const shadow = [...d.querySelectorAll('.md-diagram')].map((f) => f.shadowRoot.innerHTML);
    return { was, now: { body: document.body.childElementCount, styles: styles() }, evil: shadow.filter((h) => /@keyframes evil/.test(h)).length, drawn: shadow.length, broken: d.querySelectorAll('.md-diagram-error').length };
  }, texts);
  assert.deepEqual(left.now, left.was);
  assert.equal(left.evil, 0);
  assert.ok(left.drawn >= 5 && left.broken >= 5, JSON.stringify(left));
  assert.notEqual(size.size, '0px');
});

test('a task is only handed to New task, and an earlier reply offers neither it nor a merge', { timeout: 90_000 }, async (t) => {
  const page = await open(t, DO);
  await page.getByRole('button', { name: 'New task…' }).click();
  assert.deepEqual(await page.evaluate(() => window.app.tasks), [{ projectId: 'p', named: null, prompt: 'Fix the import test', from: 'From Cart in shop, in its words' }]);
  await page.evaluate((r) => window.app.show(r, false), DO);
  await page.waitForFunction(() => document.querySelectorAll('.rb-do button').length === 1);
  assert.deepEqual(await page.getByRole('button').allInnerTexts(), ['Open']);
});

test("a Gantt chart is drawn as wide as its document, and a picture that never loads doesn't hold it up", { timeout: 90_000 }, async (t) => {
  const page = await open(t, `Done.\n\n${DO}`);
  await page.route('**/never.png', () => {});
  const got = await page.evaluate(async () => {
    const d = document.createElement('div');
    d.style.width = '640px';
    document.body.append(d);
    const texts = ['gantt\n dateFormat YYYY-MM-DD\n section A\n One :a1, 2024-01-01, 3d', 'flowchart LR\n a["<img src=\'http://localhost/never.png\'/> hi"]-->b', 'flowchart LR\n c-->d'];
    d.innerHTML = texts.map(() => '<pre><code class="language-mermaid"></code></pre>').join('');
    d.querySelectorAll('code').forEach((c, i) => (c.textContent = texts[i]));
    const from = performance.now();
    await window.app.drawDiagrams(d, true);
    const figs = [...d.querySelectorAll('.md-diagram')];
    return { drawn: figs.length, gantt: figs[0].shadowRoot.querySelector('svg').viewBox.baseVal.width, took: performance.now() - from };
  });
  assert.equal(got.drawn, 3);
  assert.ok(got.gantt > 500 && got.gantt <= 640, JSON.stringify(got));
  assert.ok(got.took > 3000, 'the picture was waited for');
});
