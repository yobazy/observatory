import test from "node:test";
import assert from "node:assert/strict";
import { generationPrompt, parseDirections } from "../src/nebula/designGenerate.ts";
const make = (extra = {}) => JSON.stringify({ request:"req", variants:["#111111","#222222","#333333"].map(color =>
  ({ label: "Style", styles: { color, "background-color":"#ffffff", ...extra } })) });
test("generated variants match a specific request", () => {
  assert.match(generationPrompt("h1", "calm", "req"), /"request":"req"/);
  assert.equal(parseDirections("```json\n"+make({padding:"12px"})+"\n```","req")[2].styles.color,"#333333");
  assert.throws(() => parseDirections(make(),"other"));
  assert.throws(() => parseDirections(make({color:"#ffffff"}),"req"));
});
test("untrusted replies cannot specify active, malformed or unbounded CSS", () => {
  for (const styles of [{background:"url(https://example.org)"}, {color:"var(--unsafe)"}, {constructor:"oops"},
    {"font-size":"121px"}, {margin:"-1px"}, {padding:10}, {"line-height":"3"}, {"font-weight":"450"}])
    assert.throws(() => parseDirections(make(styles),"req"));
});
