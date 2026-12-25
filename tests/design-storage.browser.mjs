import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
const browser = await (process.env.WEBKIT ? webkit : chromium).launch({executablePath: process.env.WEBKIT || process.env.CHROME});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  async function load() {
    await page.setContent("<body><h1 id='title'>Example</h1><p>Details</p></body>");
    await page.addScriptTag({path:"src-tauri/src/design.js"});
    await page.evaluate(() => window.__observatoryDraft(true,1,false));
  }
  const action = data => page.evaluate(input => JSON.parse(window.__observatoryDesignAction(input)), data);
  await load();
  await page.locator("h1").click();
  await page.getByLabel("Text",{exact:true}).fill("Edited");
  const styles = ["#113344","#fedddd","#991199"].map(color => ({color,padding:"12px"}));
  assert.ok((await action({action:"styles",target:"#wrong",styles})).error);
  assert.ok((await action({action:"styles",target:"#title",styles})).ok);
  const {drafts} = await action({action:"save"});
  assert.equal(drafts[0][0].fields.text,"Edited");
  await page.reload();
  await load();
  const invalid = structuredClone(drafts);
  invalid[2][0].fields.position = "fixed";
  assert.ok((await action({action:"restore",drafts:invalid})).error);
  assert.equal(await page.locator("h1").innerText(),"Example");
  assert.ok((await action({action:"restore",drafts})).ok);
  assert.equal(await page.locator("h1").innerText(),"Edited");
  for (const i of [1,2,3]) {
    const summary=await page.evaluate(n => window.__observatoryDraft(false,n,false), i);
    assert.ok(summary.includes(styles[i-1].color));
  }
  await page.evaluate(()=>window.__observatoryDraft(false,0,false));
  assert.equal(await page.locator("h1").innerText(),"Example");
  assert.deepEqual(errors, []);
  console.log("Generated styles, page reload, atomic restore and original passed");
} finally {await browser.close();}
