// Run with node scripts/design-canvas.mjs. Real component, synthetic WebKit snapshots.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { build } from "vite";

const [bundle] = await build({
  configFile: false,
  logLevel: "error",
  build: { write: false, lib: { entry: "canvas-entry", formats: ["es"] } },
  plugins: [{
    name: "compare-test",
    enforce: "pre",
    resolveId(id) {
      if (id.endsWith("/canvas-entry")) return "\0canvas-entry";
      if (["canvas-entry", "./Markup", "../nebula/store", "../nebula/browser", "../nebula/queue", "../nebula/comments", "@tauri-apps/api/core"].includes(id)) return "\0" + id;
    },
    load(id) {
      if (id === "\0./Markup") return "export const capture = tab => window.snap(tab)";
      if (id === "\0../nebula/store") return "export const flash = text => console.log(text); export const useAppState=()=>{}";
      if (id === "\0canvas-entry") return `

        import { DesignCanvas } from "/src/components/DesignCanvas.tsx";
        import { createRoot } from "react-dom/client";
        import { createElement } from "react";
        const root = createRoot(document.body);
        window.openTab = scope => root.render(createElement(DesignCanvas, { scope, label:"Draft A", tab:"demo" }));
        window.openTab("one");
      `;
    },
  }],
});
const browser = await (process.env.WEBKIT ? webkit : chromium).launch({ executablePath: process.env.WEBKIT || process.env.CHROME });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  page.on("pageerror", e => console.error(e));
  page.on("console",m=> console.log(m.text()));
  await page.route("http://localhost/**", route => {
    const file = bundle.output.find(c => route.request().url().endsWith("/" + c.fileName));
    return route.fulfill(file ? { contentType: "application/javascript", body: file.code } :
      { contentType: "text/html", body: "<body></body>" });
  });
  await page.goto("http://localhost/");
  await page.evaluate(() => {
    window.process = { env: { NODE_ENV: "production" } };
    window.snap = () => document.createElement("canvas").toDataURL();
  });
  await page.addStyleTag({ content: bundle.output.find(c => c.fileName.endsWith(".css")).source });
  await page.addScriptTag({ type: "module", url: "/" + bundle.output.find(c => c.isEntry).fileName });
  const click = name => page.getByRole("button", { name, exact:true }).first().click();
  await click("Pin view");
  await page.getByRole("img").waitFor();
  await page.getByLabel("Card note").fill("Save me");
  await page.getByLabel("Card label").fill("Edited");
  const card = page.locator("article");
  const box = await page.locator("img").boundingBox();
  await page.mouse.move(box.x+30, box.y+30);
  await page.mouse.down();
  await page.mouse.move(box.x+150, box.y+150,{steps:6});
  await page.mouse.up();
  assert.equal(await card.evaluate(c => c.style.left), "120px");
  await click("Zoom in");
  await click("Add note");
  await click("Done");
  await page.getByRole("dialog").waitFor({state:"detached"});
  await page.evaluate(() => window.openTab("two"));
  await click("Canvas");
  await page.getByText(/Add a note, or/).waitFor();
  await click("Done");
  await page.evaluate(() => window.openTab("one"));
  await click("Canvas");
  await page.getByRole("img").waitFor();
  assert.equal(await card.count(),2);
  assert.equal(await card.filter({has:page.locator("img")}).evaluate(c => c.style.left), "120px");
  assert.ok((await page.getByLabel("Card note").evaluateAll(ns=>ns.map(n=>n.value))).includes("Save me"));
  await click("Delete");
  await click("Confirm delete");
  await click("Done");
  await click("Canvas");
  await card.first().waitFor();
  assert.equal(await card.count(),1);
  console.log("Canvas pin, arrange, save, scope isolation and delete passed");
} finally { await browser.close(); }
