// Run with node scripts/design-compare.mjs. Real component, synthetic WebKit snapshots.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { build } from "vite";

const [bundle] = await build({
  configFile: false,
  logLevel: "error",
  build: { write: false, lib: { entry: "compare-entry", formats: ["es"] } },
  plugins: [{
    name: "compare-test",
    enforce: "pre",
    resolveId(id) {
      if (id.endsWith("/compare-entry")) return "\0compare-entry";
      if (["compare-entry", "./Markup", "../nebula/store", "../nebula/browser", "../nebula/queue", "../nebula/comments", "@tauri-apps/api/core"].includes(id)) return "\0" + id;
    },
    load(id) {
      if (id === "\0./Markup") return "export const capture = tab => window.snap(tab)";
      if (id === "\0../nebula/store") return "export const flash = text => window.notice=text; export const getState=()=>({queue:{}}); export const useAppState=()=>({agents:{},queue:{}})";
      if (id === "\0../nebula/browser") return "export const labelOf=()=> 'demo'";
      if (id === "\0../nebula/queue") return "export const enqueue=(agent,brief)=>window.sent.push(brief)";
      if (id === "\0../nebula/comments") return "export const recipients=()=>[{id:'abc',name:'Test task'}]";
      if (id === "\0@tauri-apps/api/core") return "export const invoke=async(cmd, args)=>window.host(args)";
      if (id === "\0compare-entry") return `
        import { useDesign } from "/src/components/Design.tsx";
        import { DesignCompare } from "/src/components/DesignCompare.tsx";
        import { createRoot } from "react-dom/client";
        import { createElement } from "react";
        const root = createRoot(document.body);
        function Panel() {
          const design=useDesign({page:{url:"http://localhost/test",loading:false}},false);
          return createElement("section",null,createElement("button",{onClick:design.toggle},"Design"),design.panel);
        }
        window.mountDesign=()=>root.render(createElement(Panel));
        window.openTab = tab => root.render(createElement("div",{onKeyDown:()=>window.leaked=true},createElement(DesignCompare, { tab })));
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
  await click("Set baseline");
  await click("Compare");
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.getByRole("img").count(), 2);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await click("Compare");
  await click("Done");
  await click("Discard baseline");
  await click("Set baseline");
  await page.evaluate(() => window.openTab("two"));
  await page.getByRole("button", { name:"Set baseline" }).waitFor();
  assert.equal(await page.evaluate(() => new Set(window.released).size), 4);
  assert.equal(await page.evaluate(() => !!window.leaked), false);
  await page.evaluate(() => {
    window.sent=[];
    window.host=async args => JSON.stringify(args.index ? [window.value] : []);
    window.value="First";
    window.mountDesign();
  });
  await click("Design");
  assert.equal(await page.getByRole("button",{name:"Set baseline"}).isDisabled(), true);
  const save = page.getByRole("button", { name:"Save drafts", exact:true });
  await page.waitForFunction(() => !!document.querySelector(".design-tools button:enabled"));
  assert.equal(await save.count(), 1);
  await click("Design");
  await click("Design");
  await save.waitFor();
  assert.equal(await save.count(), 1);
  await page.evaluate(() => window.value="Final edit");
  await click("Review");
  const brief=page.getByLabel("Design brief");
  await brief.waitFor();
  assert.match(await brief.inputValue(), /Final edit/);
  await page.evaluate(() => window.value="Rerendered");
  await click("Send to agent");
  await brief.waitFor({state:"detached"});
  assert.deepEqual(await page.evaluate(() => window.sent), []);
  await click("Review");
  await click("Send to agent");
  await page.waitForFunction(() => window.sent.length === 1);
  assert.match(await page.evaluate(() => window.sent[0]), /Rerendered/);
  await click("A");
  await click("Review");
  await brief.waitFor();
  await page.evaluate(() => window.host=()=>new Promise(resolve=>window.finish=resolve));
  await click("Send to agent");
  await page.waitForFunction(()=>!!window.finish);
  await click("Back");
  await page.evaluate(() => window.finish(JSON.stringify(["Rerendered"])));
  assert.equal(await page.evaluate(() => window.sent.length), 1);
  console.log("Comparison, keyboard isolation, fresh review, stale rejection, queue and cancellation passed.");
} finally {
  await browser.close();
}
