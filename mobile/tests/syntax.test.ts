import { describe, expect, it } from "vitest";
import { tokenize } from "@/lib/syntax";

describe("code colour", () => {
  it("marks keywords, strings, numbers and a trailing comment in TypeScript", () => {
    expect(tokenize('const a = "x // y"; // note', "src/a.ts")).toEqual([
      { text: "const", kind: "kw" },
      { text: " a = ", kind: "plain" },
      { text: '"x // y"', kind: "str" },
      { text: "; ", kind: "plain" },
      { text: "// note", kind: "com" },
    ]);
  });

  it("a number inside a name isn't one", () => {
    expect(tokenize("x2 = 42", "a.py")).toEqual([
      { text: "x2 = ", kind: "plain" },
      { text: "42", kind: "num" },
    ]);
  });

  it("Python's comments start with #, and its keywords are its own", () => {
    expect(tokenize("def f(): # hi", "a.py")).toEqual([
      { text: "def", kind: "kw" },
      { text: " f(): ", kind: "plain" },
      { text: "# hi", kind: "com" },
    ]);
  });

  it("an unknown kind of file is one plain run", () => {
    expect(tokenize("const x = 1", "README")).toEqual([{ text: "const x = 1", kind: "plain" }]);
  });
});
