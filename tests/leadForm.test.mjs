// A reply's parts in a lead's chat, with real keys in a real browser. A
// form's answers are written into the reply box as you type, and the box must
// not take the focus with them; a picture enlarges to the reply's width. The chat is the app's own
// (LeadTalk.tsx), bundled on its own with its one thread stood in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const F = '```';
const REPLY = `**Pick**\n\n${F}obs-form\nDeploy\nBranch: [ ]\nNote: [ ]\n${F}\n\n${F}obs-checklist\nBefore\n[ ] One\n[ ] Two\n${F}\n\n${F}obs-shots\nBefore: /shots/before.png\nAfter: /shots/after.png\n${F}`;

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

/** The chat, open in a page of its own. */
const open = async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.getByRole('textbox', { name: 'Branch' }));
  return page;
};

test("typing in a form in a lead's chat stays in the form", { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  const branch = page.getByRole('textbox', { name: 'Branch' });
  const note = page.getByRole('textbox', { name: 'Note' });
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

test("a reply's picture enlarges to its width, and Esc goes back to it", { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  const small = page.getByRole('button', { name: 'Before', exact: true });
  await small.focus();
  await page.keyboard.press('Enter');
  const big = page.locator('.rd-big-at');
  await big.waitFor({ state: 'attached' });
  const [at, all] = await Promise.all([big, page.locator('.rb-shots')].map((l) => l.evaluate((el) => el.clientWidth)));
  assert.ok(all > 100 && at > all * 0.9, `it's ${at}px wide in ${all}px`);
  await page.waitForFunction(() => document.querySelector('.rd-big img')?.getBoundingClientRect().width > 100, null, { timeout: 10_000 });
  await page.keyboard.press('Escape');
  await big.waitFor({ state: 'detached' });
  // It's given back a frame later.
  await page
    .waitForFunction(() => document.activeElement?.closest('.rb-shots .rd-pic')?.querySelector('[alt="Before"]'), null, { timeout: 10_000 })
    .catch(() => assert.fail('the small picture lost the focus'));
});
