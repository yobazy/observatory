import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { versions } from "../scripts/lib/versions.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the version is the same in every file that holds it", () => {
  const found = versions(read);
  assert.equal(Object.keys(found).length, 5);
  assert.deepEqual([...new Set(Object.values(found))], [JSON.parse(read("package.json")).version]);
});

test("a file left behind shows its own version", () => {
  const behind = versions((path) => (path.endsWith("Cargo.toml") ? read(path).replace(/^version = ".*"/m, 'version = "0.0.1"') : read(path)));
  assert.equal(behind["src-tauri/Cargo.toml"], "0.0.1");
});
