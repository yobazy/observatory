// Fluid Home's project list opens on the project you're in, however far down.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement as h } from "react";
import { setState } from "${src}nebula/store.ts";
import { FluidHome } from "${src}components/FluidHome.tsx";
import "${src}styles.css";
import "${src}components/fluid.css";
const projects = Object.fromEntries(Array.from({ length: 50 }, (_, i) => ["p" + i, { id: "p" + i, name: "project " + i, repo_path: "/p" + i, sort_order: i }]));
setState({ loaded: true, view: "home", projects, worktrees: {}, agents: {}, selectedProject: "p44" });
createRoot(document.getElementById("root")).render(h("div", { style: { height: 600, width: 1100, display: "flex", overflow: "hidden" } }, h(FluidHome, { add() {}, task() {} })));
`;

test('the project you are in is in view when Home opens', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.fluid-project[aria-current="true"]'));
  const seen = await page.evaluate(() => {
    const row = document.querySelector('.fluid-project[aria-current="true"]').getBoundingClientRect();
    const list = document.querySelector('.fluid-projects').getBoundingClientRect();
    return { name: document.querySelector('.fluid-project[aria-current="true"]').title, tall: list.height <= 600, inView: row.top >= list.top && row.bottom <= list.bottom };
  });
  assert.deepEqual(seen, { name: 'project 44', tall: true, inView: true });
});
