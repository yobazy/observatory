import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, src } from "./support/page.mjs";

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
const Col=({id,hidden})=><div id={id} className="column column-terminal" style={{height:600}}>
  {hidden && <div className="reveal"><button>Show threads</button></div>}
  <section className="pane"><div className="pane-body"/></section>
</div>;
createRoot(document.getElementById("root")).render(<><Col id="shown"/><Col id="hidden" hidden/></>);`;

test("the thread fills its column with a list beside it hidden, as it does with it shown", { timeout: 60000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator("#hidden .reveal"));
  const height = (id) => page.locator(`#${id} .pane`).evaluate((e) => Math.round(e.getBoundingClientRect().height));
  assert.equal(await height("shown"), 600);
  assert.equal(await height("hidden"), 600);
});
