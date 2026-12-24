// Filling in a reply's form in a lead's chat, with real keys in a real
// browser: the answers are written into the reply box as you type, and the
// box must not take the focus with them. The chat is the app's own
// (LeadTalk.tsx), bundled on its own with its one thread stood in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { rolldown } from 'rolldown';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const F = '```';
const REPLY = `**Pick**\n\n${F}obs-form\nDeploy\nBranch: [ ]\nNote: [ ]\n${F}\n\n${F}obs-checklist\nBefore\n[ ] One\n[ ] Two\n${F}`;

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { LeadTalk } from "${src}components/LeadTalk.tsx";
import { standIn } from "${src}nebula/pane.ts";
import { setState } from "${src}nebula/store.ts";
const agent = { id: "lead", worktree_id: "w", name: "Lead", kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: "s", claude_session_id: "s", status_changed_at: 1000, model: null, effort: null, recent_prompts: [] };
setState({ agents: { lead: agent } });
standIn("lead", { entries: [{ n: 0, kind: "you", text: "go", at: 900, steps: [] }, { n: 1, kind: "claude", text: ${JSON.stringify(REPLY)}, at: 1000, steps: [] }], dropped: 0, turnEndedAt: 1000000 });
createRoot(document.getElementById("root")).render(createElement(LeadTalk, { agent, lead: { agentId: "lead", projectId: null, machine: null, pet: { kind: "jaguar", coat: "jaguar" }, name: "Lead", title: "Top lead", model: null, acts: false, level: null, listedAs: null, where: null } }));
`;

async function bundle() {
  const b = await rolldown({
    input: 'page',
    platform: 'browser',
    logLevel: 'silent',
    // Vite's own imports (a worker, a file's address) have nothing to do here.
    plugins: [
      {
        name: 'page',
        resolveId: (id) => (id === 'page' ? `${src}page.tsx` : /\?(worker|url|raw)/.test(id) ? `\0none:${id}` : null),
        load: (id) => (id === `${src}page.tsx` ? PAGE : id.startsWith('\0none:') ? 'export default class {}' : null),
      },
    ],
    moduleTypes: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.woff2': 'empty' },
    transform: { define: { 'import.meta.env.DEV': 'false', 'import.meta.env.MODE': '"test"', 'process.env.NODE_ENV': '"production"' } },
  });
  return (await b.generate({ format: 'esm', codeSplitting: false })).output[0].code;
}

/** Playwright's own Chromium, or the Chrome already there, as on GitHub's machines. */
const launch = () => chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));

test("typing in a form in a lead's chat stays in the form", { timeout: 90_000 }, async (t) => {
  const code = await bundle();
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const wrong = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.route('http://localhost/**', (r) =>
    r.request().url().endsWith('/page.js')
      ? r.fulfill({ contentType: 'text/javascript', body: code })
      : r.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div><script type="module" src="/page.js"></script>' }),
  );
  await page.goto('http://localhost/');
  const branch = page.getByRole('textbox', { name: 'Branch' });
  const note = page.getByRole('textbox', { name: 'Note' });
  await branch.waitFor({ timeout: 20_000 }).catch((e) => assert.fail(`${e.message}\n${wrong.join('\n')}`));
  const box = page.locator('textarea').last();

  await branch.focus();
  await page.keyboard.type('release', { delay: 30 });
  await page.keyboard.press('Tab');
  await page.keyboard.type('not on Friday', { delay: 30 });
  assert.equal(await branch.inputValue(), 'release');
  assert.equal(await note.inputValue(), 'not on Friday');
  assert.equal(await box.inputValue(), 'My answers to “Deploy”:\n- Branch: release\n- Note: not on Friday');

  const one = page.getByRole('checkbox', { name: 'One' });
  await one.focus();
  await page.keyboard.press('Space');
  // The box used to take the focus a frame later.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.ok(await one.evaluate((el) => el === document.activeElement && el.checked), 'the ticked item lost the focus');
  assert.match(await box.inputValue(), /I've done these from “Before”:\n- One$/);
});
