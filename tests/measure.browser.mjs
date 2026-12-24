// CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tests/measure.browser.mjs
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const browser = await (process.env.WEBKIT ? webkit : chromium).launch({ executablePath: process.env.WEBKIT || process.env.CHROME });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.setContent(`<style>body{margin:0;height:2000px}button{position:absolute;width:100px;height:50px;top:20px;left:20px}button+button{top:90px;left:160px}</style>
    <button onclick="window.clicked=true">One</button><button>Two</button>`);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const file of ["pick", "measure"]) await page.addScriptTag({ path: "src-tauri/src/" + file + ".js" });
  await page.evaluate(() => new Promise(resolve => {
    window.picks = [];
    window.addEventListener("message", (e) => {
      if (e.data.type === "mode") resolve();
      if (e.data.type === "pick") window.picks.push(e.data);
    });
    window.postMessage({ observatory: true, type: "mode", on: true }, "*");
  }));
  const panel = page.locator("[data-observatory=measure]");
  await page.mouse.move(30, 30);
  await panel.getByText(/100 × 50/).waitFor();
  await page.keyboard.down("Alt");
  await page.mouse.move(200, 120);
  await panel.getByText(/40 px.*20 px/).waitFor();
  await page.keyboard.up("Alt");
  await panel.getByText(/Padding/).waitFor();
  await page.mouse.click(200, 120);
  await page.waitForFunction(() => window.picks.length === 1);
  assert.equal(await page.evaluate(() => picks[0].tag), "button");
  await page.mouse.down();
  await page.mouse.move(30, 30);
  await panel.getByText("170 × 90").waitFor();
  await page.mouse.up();
  await page.waitForFunction(() => window.picks.length === 2);
  const picks = await page.evaluate(() => window.picks);
  assert.equal(picks[1].selector, "@region(30,30,170,90)");
  assert.deepEqual(picks[1].rect, { x: 30, y: 30, width: 170, height: 90 });
  await page.evaluate(() => window.postMessage({
    observatory: true, type: "pins", pins: [{ selector: picks[1].selector, n: 2 }],
  }, "*"));
  await page.locator("[data-observatory]").getByText("2").waitFor();
  await page.mouse.down();
  await page.mouse.move(60, 50);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.evaluate(() => new Promise(resolve => {
    const done = e => { if (e.data.type === "mode") resolve(); };
    window.addEventListener("message", done);
    window.postMessage({ observatory: true, type: "mode", on: false }, "*");
  }));
  await page.mouse.click(30, 30);
  assert.equal(await page.evaluate(() => window.clicked), true);
  assert.equal(await page.evaluate(() => picks.length), 2);
  assert.equal(await panel.count(), 0);
  assert.deepEqual(errors, []);
  console.log("Hover, two-axis gaps, click, region, pin and deactivation passed");
} finally {
  await browser.close();
}
