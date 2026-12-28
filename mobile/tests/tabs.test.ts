// Every tab the bar lists has its screen: expo-router drops one that hasn't,
// with only a warning.
import { expect, it } from "vitest";

declare const process: { getBuiltinModule(name: string): unknown };
type Files = { existsSync(at: URL): boolean; readFileSync(at: URL, how: "utf8"): string };
const { existsSync, readFileSync } = process.getBuiltinModule("node:fs") as Files;

const at = (path: string) => new URL(`../src/app/(tabs)/${path}`, import.meta.url);

it("each tab has a screen", () => {
  const names = [...readFileSync(new URL("../src/lib/tabs.tsx", import.meta.url), "utf8").matchAll(/\{ name: "(\w+)", title:/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(3);
  expect(names.filter((n) => !existsSync(at(`${n}.tsx`)))).toEqual([]);
});
