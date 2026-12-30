import assert from "node:assert/strict";
import { test } from "node:test";
import { firstWords } from "../src/nebula/firstWords.ts";
import { listAge } from "../src/nebula/listAge.ts";
import { CLOSE_LINE } from "../src/nebula/closeLine.ts";

test("a new thread goes by its task's first words", () => {
  assert.equal(firstWords("Fix the cart.\n\nIt drops the second item."), "Fix the cart");
  assert.equal(firstWords("\n## Fix the **cart**"), "Fix the cart");
  assert.equal(firstWords("Look at [the report](https://example.org/a) and say what's wrong with it, page by page"), "Look at the report and say what's wrong with…");
  assert.equal(firstWords("👩‍💻".repeat(3) + " déjà vu"), "👩‍💻".repeat(3) + " déjà vu");
  assert.equal(Array.from(firstWords("x".repeat(90))).length, 49);
});

test("the app's own lines aren't its words, and no words is no name", () => {
  assert.equal(firstWords("Tidy up\n\n" + CLOSE_LINE), "Tidy up");
  for (const none of ["", "  \n ", "---\n***"]) assert.equal(firstWords(none), "");
});

test("a list says whether it can still change and when it last did", () => {
  const at = (...d) => new Date(2026, 11, ...d).getTime();
  const now = at(29, 21, 0);
  assert.equal(listAge(at(29, 19, 42) / 1000, false, true, now), "Live, updated 7:42 PM");
  assert.equal(listAge(at(27, 9, 5) / 1000, false, true, now), "Live, updated Dec 27, 9:05 AM");
  assert.equal(listAge(at(29, 19, 42) / 1000, false, false, now), "Last known, updated 7:42 PM");
  assert.equal(listAge(at(29, 19, 42) / 1000, true, true, now), "Final, thread archived");
  assert.equal(listAge(undefined, false), "Live");
});
