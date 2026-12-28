// A reply's table, its column edges dragged with a real pointer in a real
// browser, and what drawing one again costs the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import "${src}styles.css";
import { Md } from "${src}components/reader/Md.tsx";
const root = createRoot(document.getElementById("root"));
window.pressed = 0;
window.show = (end) => root.render(createElement("div", { onPointerDownCapture: () => window.pressed++ }, createElement(Md, { text: "| Name | Notes |\\n|---|---|\\n| one | two |\\n\\n" + end })));
window.show("first");
`;

/** Notes each pointer, wheel or touch listener put on an element. */
const watch = [
  () => {
    window.added = [];
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, ...rest) {
      if (this instanceof Element && /^(pointer|wheel|touch)/.test(type)) window.added.push(type);
      return add.call(this, type, ...rest);
    };
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
      const on = Object.getOwnPropertyDescriptor(HTMLElement.prototype, `on${type}`);
      Object.defineProperty(HTMLElement.prototype, `on${type}`, { ...on, set(f) { window.added.push(type); on.set.call(this, f); } });
    }
  },
];

const open = async (t) => {
  const { page, ready } = await openPage(t, PAGE, { before: watch });
  await ready(page.locator('.col-grip').first());
  return page;
};
const widths = (page) => page.locator('th').evaluateAll((ths) => ths.map((th) => Math.round(th.getBoundingClientRect().width)));
const drag = async (page, dx) => {
  const box = await page.locator('.col-grip').first().boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + 40, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(x + dx + 200, y + 40);
};

test('a reply with a table drawn again puts no pointer listener on an element', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.evaluate(() => ((window.added = []), window.show('second')));
  await page.getByText('second').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.col-grip').length === 2);
  assert.deepEqual(await page.evaluate(() => window.added), []);
});

test("dragging a column's edge resizes it until you let go, and the table keeps it when drawn again", { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  const [name, notes] = await widths(page);
  await drag(page, 60);
  assert.deepEqual(await widths(page), [name + 60, notes]);
  assert.equal(await page.locator('table.is-resizing').count(), 0);
  await page.evaluate(() => window.show('second'));
  await page.getByText('second').waitFor();
  await page.waitForFunction(() => document.querySelector('table.is-sized'));
  assert.deepEqual(await widths(page), [name + 60, notes]);
  await drag(page, -20);
  assert.deepEqual(await widths(page), [name + 40, notes]);
});

test("pressing a column's edge still reaches what's around the table, which focuses its card", { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await drag(page, 10);
  assert.equal(await page.evaluate(() => window.pressed), 1);
});
