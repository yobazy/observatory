import { build } from "vite";
import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";

const entry = "verify-entry";
const modules = {
  "./Markup": "export const capture = () => window.snapshot()",
  "../nebula/browser": "export const labelOf=()=> 'demo'",
  "../nebula/store": "export const getState=()=>window.state, useAppState=getState, flash=msg=>window.error=msg",
  [entry]: `
    import { createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { useDesignVerification } from "/src/components/DesignVerification.tsx";
    window.state={agents:{}, queue:{}};
    const root=createRoot(document.body);
    function Panel({loading,visible}) {
      window.tool=useDesignVerification({page:{url:"http://localhost/", loading}}, true, visible);
      return window.tool.panel;
    }
    window.render=(loading=false, visible=0)=>root.render(createElement(Panel,{loading,visible}));
    window.render(false,1);
  `,
};
const [bundle] = await build({
  configFile: false, logLevel: "error",
  build:{write:false,lib:{entry,formats:["es"]}},
  plugins:[{name:"verification",enforce:"pre",
    resolveId(id) {
      if(id.endsWith("/"+entry)) return "\0"+entry;
      if(Object.hasOwn(modules,id)) return "\0"+id;
    },
    load(id){ if(id.startsWith("\0")) return modules[id.slice(1)]; },
  }],
});
const browser = await (process.env.WEBKIT ? webkit : chromium).launch({ executablePath: process.env.WEBKIT || process.env.CHROME });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("http://demo.test/**", route => {
    const asset = bundle.output.find(a => route.request().url().endsWith("/"+a.fileName));
    return route.fulfill(asset ? {body:asset.code,contentType:"application/javascript"} : {body:"<body></body>",contentType:"text/html"});
  });
  await page.goto("http://demo.test/");
  await page.evaluate(() => {
    window.process = {env:{NODE_ENV:"production"}};
    window.calls = 0;
    window.snapshot = () => new Promise(resolve => {
      const canvas=document.createElement("canvas");
      canvas.width=20; canvas.height=10;
      const ctx=canvas.getContext("2d");
      ctx.fillStyle=++window.calls === 1 ? "red" : "blue";
      ctx.fillRect(0,0,20,10);
      canvas.toBlob(blob=>resolve(URL.createObjectURL(blob)));
    });
  });
  await page.addScriptTag({type:"module",url:"/"+bundle.output.find(c=>c.isEntry).fileName});
  await page.waitForFunction(()=>window.tool);
  await page.evaluate(async()=>{
    const prepared=await window.tool.prepare("Design review");
    const agent={id:"one",recent_prompts:[],status:"finished",status_changed_at:1};
    state.agents.one=agent;
    state.queue.one=[{id:"q1",text:"Design review"}];
    window.tool.track(prepared,agent,"queued");
    window.render();
  });
  await page.getByText("Waiting in queue").waitFor();
  await page.evaluate(()=>{
    state.queue.one=[];
    state.agents.one={...state.agents.one,status_changed_at:10,recent_prompts:[{text:"Design review",submitted_at:5}]};
    window.render(true);
  });
  // Long enough for it to take a picture, which it doesn't while the page loads.
  await page.waitForTimeout(1300);
  assert.equal(await page.evaluate(()=>window.calls),1);
  await page.evaluate(()=>window.render());
  await page.getByText("200 pixels differ").waitFor();
  await page.getByText("View comparison").click();
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.locator("canvas").count(),1);
  assert.equal(await page.locator("img").count(),2);
  await page.keyboard.press("Escape");
  await page.getByText("Dismiss").click();
  assert.equal(await page.evaluate(()=>window.error), undefined);
  console.log("Queued verification, reload gating, changed pixels and comparison passed.");
} finally { await browser.close(); }
