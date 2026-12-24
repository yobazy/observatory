import { test } from "node:test";
import assert from "node:assert/strict";
import { designBrief, readDraft } from "../src/nebula/design.ts";

test("design drafts accept only bounded, validated edits", () => {
  for (const changes of [null, ["one", 2], ["a".repeat(4097)], Array(31).fill("x")])
    assert.equal(readDraft({ index: 1, changes }), null);
  for (const index of [0, 4, 1.1, "1", null])
    assert.equal(readDraft({ index, changes: ["test"] }), null);
  assert.deepEqual(readDraft({ index: 3, changes: ["text\nedit", "api_key=xyz"] }),
    { index: 3, lines: ["text edit", "[redacted]"] });
});
test("a review names the draft and omits credentials and queries", () => {
  const text = designBrief("https://me:pass@example.com/item?token=abc#private", 2, ["padding: 12px"]);
  assert.match(text, /design B on https:\/\/example.com\/item /);
  assert.match(text, /padding: 12px/);
  assert.doesNotMatch(text, /pass|token|private/);
});
