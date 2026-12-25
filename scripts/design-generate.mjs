// Run with node scripts/design-generate.mjs. Real component, synthetic WebKit snapshots.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { build } from "vite";

const [bundle] = await build({
  configFile: false,
  logLevel: "error",
  build: { write: false, lib: { entry: "generate-entry", formats: ["es"] } },
  plugins: [{
    name: "generate-test",
    enforce: "pre",
    resolveId(id) {
      if (id.endsWith("/generate-entry")) return "\0generate-entry";
      if (["generate-entry", "./Markup", "../nebula/store", "../nebula/browser", "../nebula/queue", "../nebula/comments", "@tauri-apps/api/core"].includes(id)) return "\0" + id;
    },
    load(id) {
      if (id === "\0./Markup") return "export const capture = tab => window.snap(tab)";
      if (id === "\0../nebula/store") return "export const flash = text => window.notice=text; export const useAppState=()=>{}";
      if (id === "\0../nebula/browser") return "export const labelOf=()=> 'demo'";
      if (id === "\0../nebula/queue") return "export const enqueue=(agent,brief,opts)=>window.send(brief,opts)";
      if (id === "\0../nebula/comments") return "export const recipients=(_,owner)=>owner!=='demo'?[]:[{id:'abc',name:'Test task',session_id:'session',kind:'Claude'}]";
      if (id === "\0@tauri-apps/api/core") return "export const invoke=async(cmd, args)=>window.host(args)";
      if (id === "\0generate-entry") return `
        import { DesignGenerate } from "/src/components/DesignGenerate.tsx";
        import { createRoot } from "react-dom/client";
        import { createElement } from "react";
        createRoot(document.body).render(createElement(DesignGenerate, {
          file:{page:{designOwner:"demo"}},target:"h1",apply:async styles=>window.styles=styles
        }));
      `;
    },
  }],
});
const browser = await (process.env.WEBKIT ? webkit : chromium).launch({ executablePath: process.env.WEBKIT || process.env.CHROME });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  page.on("pageerror", e => console.error(e));
  await page.route("http://localhost/**", route => {
    const file = bundle.output.find(c => route.request().url().endsWith("/" + c.fileName));
    return route.fulfill(file ? { contentType: "application/javascript", body: file.code } :
      { contentType: "text/html", body: "<body></body>" });
  });
  await page.goto("http://localhost/");
  await page.evaluate(() => {
    window.process = { env: { NODE_ENV: "production" } };
    window.released = [];
    window.snap = tab => "blob:" + tab + Math.random();
    URL.revokeObjectURL = url => window.released.push(url);
  });
  await page.addScriptTag({ type: "module", url: "/" + bundle.output.find(c => c.isEntry).fileName });
  const click = name => page.getByRole("button", { name, exact:true }).click();
  await page.evaluate(() => {
    window.send = (brief, opts) => {
      window.stay = opts.stay;
      window.answer = JSON.stringify({request: brief.split('"request":"')[1].split('"')[0],
        variants:["#111111","#222222","#333333"].map(color=>({label:"Test", styles:{color,"background-color":"#ffffff"}}))});
      return "sent";
    };
    window.host = () => ({entries:[{kind:"claude", text:window.answer}]});
  });
  await click("Generate");
  await click("Ask for three variations");
  const replace = "Replace styles on this element in A, B and C";
  await page.getByRole("button", {name:replace}).waitFor();
  assert.equal(await page.evaluate(()=>window.styles), undefined);
  assert.equal(await page.evaluate(()=>window.stay), true);
  await page.keyboard.press("Escape");
  await click("Stay");
  await click(replace);
  assert.equal(await page.evaluate(()=>window.styles.length), 3);
  await page.evaluate(() => window.host=()=>null);
  await click("Generate");
  await click("Ask for three variations");
  await page.getByText("Paste reply manually").click();
  await page.getByLabel("Agent JSON").fill(await page.evaluate(()=>window.answer));
  await click("Check reply");
  await click(replace);
  console.log("Generation, validation, dismissal guard, explicit apply and manual paste passed.");
} finally { await browser.close(); }
