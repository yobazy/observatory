// CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tests/design-editor.browser.mjs
import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";

const browser = await (process.env.WEBKIT ? webkit : chromium).launch({ executablePath: process.env.WEBKIT || process.env.CHROME });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(2000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent('<h1 style="padding:2px!important">Test</h1><button onclick="window.hit=true">Hello</button>');
  await page.evaluate(() => {
    window.edits = {};
    window.addEventListener("message", ({ data }) => {
      if (data.type === "design-change") window.edits[data.index] = data.changes;
    });
  });
  for (const file of ["pick","design"]) await page.addScriptTag({ path: "src-tauri/src/" + file + ".js" });
  async function mode(index, type = "design") {
    await page.evaluate(({ index,type }) => {
      window.postMessage({ observatory:true, type:"mode", on:false },"*");
      window.postMessage({ observatory:true, type, on:true, index },"*");
    }, { index,type });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  const title = page.locator("h1");
  const padding = () => title.evaluate(el => getComputedStyle(el).padding);
  await mode(1);
  await page.getByText("Hello").click();
  assert.equal(await page.evaluate(() => window.hit), undefined);
  await title.click();
  await page.getByLabel("Padding").fill("20");
  await page.getByLabel("Text", {exact:true}).fill("One");
  assert.equal(await padding(), "20px");
  await mode(2);
  assert.equal(await padding(), "2px");
  assert.equal(await title.innerText(), "Test");
  await title.dblclick();
  await page.getByLabel("Edit text").fill("Two");
  await page.keyboard.press("Enter");
  assert.equal(await title.innerText(), "Two");
  await mode(1);
  assert.equal(await title.innerText(), "One");
  assert.equal(await padding(), "20px");
  await title.click();
  await page.getByText("Try 3 styles").click();
  await page.getByText("Replace styles on this element?").click();
  assert.equal(await padding(), "12px 18px");
  await mode(2);
  assert.equal(await title.innerText(), "Two");
  assert.equal(await padding(), "14px 22px");
  await mode(3);
  assert.equal(await padding(), "20px 24px");
  await mode(0);
  assert.equal(await padding(), "2px");
  assert.equal(await title.innerText(), "Test");
  await mode(undefined,"design-clear");
  await mode(1);
  assert.deepEqual(await page.evaluate(() => window.edits), {1:[],2:[],3:[]});
  await title.evaluate(el => { el.style.cssText = "padding-left:6px!important"; });
  await title.click();
  await page.getByLabel("Padding").fill("30px");
  await mode(0);
  assert.equal(await title.evaluate(el => el.style.paddingLeft), "6px");
  assert.equal(await title.evaluate(el => el.style.paddingRight), "");
  assert.equal(await title.evaluate(el => el.style.getPropertyPriority("padding-left")), "important");
  const snapshot = () => page.evaluate(() => JSON.parse(window.__observatoryDraft(false, 1, false)));
  await mode(1);
  await title.click();
  await page.getByLabel("Text", {exact:true}).fill("Final keystroke");
  await page.getByLabel("Padding").fill("24");
  const line = (await snapshot())[0];
  assert.match(line, /Final keystroke/);
  assert.match(line, /24px/);
  assert.equal(await page.locator("[data-observatory=design]").count(), 0);
  await title.evaluate(el => {
    el.firstChild.data = "Framework copy";
    el.style.paddingLeft = "13px";
  });
  assert.deepEqual(await snapshot(), []);
  assert.equal(await title.innerText(), "Framework copy");
  assert.equal(await title.evaluate(el => el.style.paddingLeft), "13px");
  assert.equal(await title.evaluate(el => el.style.paddingRight), "");
  assert.deepEqual(errors, []);
  console.log("Design editor passed");
} finally {
  await browser.close();
}
