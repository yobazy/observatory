// An archived thread in the Read view, in a real browser: all of it to read,
// and nowhere to write until it's restored.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, src, until } from "./support/page.mjs";

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { setState } from "${src}nebula/store.ts";
import { Reader } from "${src}components/reader/Reader.tsx";
import { useAppState } from "${src}nebula/store.ts";
import { selfCards } from "${src}components/PaneCards.tsx";
window.selfCards=selfCards;
const a={id:"a",name:"Checkout",kind:"claude",role:"worker",worktree_id:"w",archived:true,archived_at:200,session_id:"s",alive:false,unseen:false,status:"needs_feedback",status_changed_at:100,recent_prompts:[]};
setState({agents:{a},view:"sessions",worktrees:{w:{id:"w",project_id:"p",path:"/shop",branch:"main",is_main:true}},projects:{p:{id:"p",name:"Shop",repo_path:"/shop"}}});
window.archive=(on)=>setState({agents:{a:{...a,archived:on,status:"finished"}}});
function View(){const s=useAppState();return <div style={{height:600,display:"flex",flexDirection:"column"}}><Reader agent={s.agents.a} root="/shop" onTerminal={()=>{}} question={null} onPick={()=>{}}/></div>}
createRoot(document.getElementById("root")).render(<View/>);`;
const swap = {
  "/reader/useTranscript.ts": (s) => s.replace(/(export function useTranscriptRead.*?\{\n)/,
    '$1 return window.t ??= { t:{dropped:0,entries:[{n:0,kind:"you",at:1,steps:[],text:"Is delivery ready?"},{n:1,kind:"claude",at:2,steps:[],text:"Delivery by Friday is ready."}]},view:{kind:"ready"},retry(){},retrying:false };\n'),
};

test("an archived thread reads whole with no reply box, until it's restored", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { swap });
  await ready(page.getByText("Delivery by Friday is ready."));
  assert.equal(await page.locator(".rd-archived").innerText().then((s) => s.replace(/\s+/g, " ")), "Archived, read only Restore");
  assert.equal(await page.locator("[data-composer]").count(), 0);
  await page.evaluate(() => window.archive(false));
  await until(() => page.locator("[data-composer]").count(), 1);
  assert.equal(await page.locator(".rd-archived").count(), 0);
});

test("it reads where its terminal would be, which nebula doesn't keep", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { swap });
  await ready(page.locator(".rd-archived"));
  const cards = (views, canRead, archived) => page.evaluate(([views, canRead, archived]) => {
    const all = views.map((view, i) => ({ id: String(i), view }));
    return window.selfCards(all, all[0], "a", canRead, false, archived);
  }, [views, canRead, archived]);
  assert.deepEqual(await cards(["terminal"], true, true), { term: null, read: "0", termFocused: false });
  assert.deepEqual(await cards(["terminal", "read"], true, true), { term: null, read: "1", termFocused: false });
  assert.deepEqual(await cards(["terminal"], true, false), { term: "0", read: null, termFocused: true });
  // One with no conversation has only its terminal's card.
  assert.deepEqual(await cards(["terminal"], false, true), { term: "0", read: null, termFocused: true });
});
