// A project lead with a conversation already under way. Keep nebula offline
// so we can read exactly what would go to the lead, in order.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openPage, src, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { LeadDesk } from "${src}components/LeadDesk.tsx";
import { standIn } from "${src}nebula/pane.ts";
import { getState, setState } from "${src}nebula/store.ts";
import { dropFiles } from "${src}nebula/dropfiles.ts";
const agent = { id: "lead", worktree_id: "w", name: "Lead demo", kind: "claude", status: "running", alive: true, unseen: false, session_id: "s", status_changed_at: Date.now(), model: "opus", effort: "low", recent_prompts: [] };
const lead = { agentId: "lead", projectId: "p", machine: null, pet: { kind: "dog", coat: "golden" }, name: "demo", title: "Demo lead", model: "opus", acts: false, level: 1, listedAs: "p", where: null };
setState({ agents: { lead: agent }, link: { state: "connecting" } });
window.queue = () => (getState().queue.lead ?? []).map(q => q.text);
window.drop = () => {
  const r = document.querySelector(".chat-compose").getBoundingClientRect();
  dropFiles(r.left + 20, r.top + 10, ["/tmp/home screen.png", "/tmp/demo.mov", "/tmp/notes.txt"]);
};
document.getElementById("root").style.cssText = "display:grid;grid-template:680px / 1060px";
const root = createRoot(document.getElementById("root"));
window.show = (status, text, suggestNext = true) => {
  setState({ prefs: { ...getState().prefs, suggestNext } });
  const entries = ["Lead instructions", "What changed?", text].map((text, n) => ({ n, kind: n === 2 ? "claude" : "you", text, at: 1000 + n, steps: [] }));
  standIn("lead", { entries, dropped: 0 });
  root.render(<LeadDesk agent={{ ...agent, status }} lead={lead} />);
};
window.show("running", "The dashboard is ready.");
`;

const open = async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const box = page.getByRole('textbox', { name: 'Message Demo lead' });
  await ready(box);
  await page.evaluate((css) => document.head.prepend(Object.assign(document.createElement('style'), { textContent: css })), readFileSync(`${src}styles.css`, 'utf8'));
  page.setDefaultTimeout(12_000);
  return { page, box, queued: () => page.evaluate(() => window.queue()) };
};

test('a suggested question stays editable with the dropped files and only Enter queues it', async (t) => {
  const { page, box, queued } = await open(t);
  await page.evaluate(() => window.drop());
  await page.getByRole('button', { name: 'Take demo.mov out of the reply' }).click();
  await page.getByRole('button', { name: "What's waiting on me?" }).click();
  assert.equal(await box.inputValue(), "What's waiting on me?");
  assert.deepEqual(await queued(), []);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Check this.');
  await page.keyboard.press('Enter');
  await until(queued, ["What's waiting on me?\nCheck this. '/tmp/home screen.png' /tmp/notes.txt"]);
  assert.equal(await box.inputValue(), '');
  assert.equal(await page.locator('.rd-attached').count(), 0);
});

test('the plus adds a file and a model switch goes ahead of the attachment-only message', async (t) => {
  const { page, box, queued } = await open(t);
  await page.getByRole('button', { name: 'Attach', exact: true }).click();
  await page.getByText('Add files or photos…').click();
  await page.getByRole('button', { name: 'Take brief.pdf out of the reply' }).waitFor();
  assert.equal(await box.inputValue(), '');
  await page.locator('.rd-strip-model').click();
  assert.equal(await page.getByText('Continue in another agent').count(), 0);
  await page.getByRole('menuitemradio', { name: /Sonnet/ }).first().click();
  await until(queued, ['/model sonnet']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await until(queued, ['/model sonnet', '/Users/dev/Documents/brief.pdf']);
});

test('a new reply offers follow-ups and turning suggestions off removes them', async (t) => {
  const { page, box } = await open(t);
  await page.evaluate(() => window.show('finished', 'The dashboard is ready.'));
  await page.getByRole('button', { name: "What's left to do?" }).click();
  assert.equal(await box.inputValue(), "What's left to do?");
  await box.fill('');
  await page.evaluate(() => window.show('finished', 'The dashboard is ready.', false));
  await until(() => page.getByRole('group', { name: 'Suggested next prompts' }).count(), 0);
});

test('a letter answers the open question only when the draft carries nothing else', async (t) => {
  const { page, box, queued } = await open(t);
  await page.evaluate(() => window.show('running', 'QUESTION Release: Ship today? | A Yes | B Wait'));
  await box.fill('A');
  await page.getByText('Answers Release').waitFor();
  assert.equal(await page.locator('.rd-next').count(), 0);
  await page.evaluate(() => window.drop());
  await page.locator('.rd-attached').waitFor();
  assert.equal(await page.locator('.desk-spoken').count(), 0);
  await box.press('Enter');
  await until(queued, ["A '/tmp/home screen.png' /tmp/demo.mov /tmp/notes.txt"]);
});
