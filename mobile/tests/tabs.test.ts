// Every tab the bar lists has its screen: expo-router drops one that hasn't,
// with only a warning.
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const at = (path: string) => new URL(`../src/app/(tabs)/${path}`, import.meta.url);

it("each tab has a screen", () => {
  const names = [...readFileSync(at("_layout.tsx"), "utf8").matchAll(/\{ name: "(\w+)", title:/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(3);
  expect(names.filter((n) => !existsSync(at(`${n}.tsx`)))).toEqual([]);
});
