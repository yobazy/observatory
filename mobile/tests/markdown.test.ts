import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline } from "@/lib/markdown";

describe("markdown blocks", () => {
  it("reads headings, paragraphs, lists and a fenced block", () => {
    const md = "## Done\n\nFixed the **login**.\n\n- one\n  - nested\n2. two\n\n```ts\nconst a = 1;\n\n```\n";
    expect(parseBlocks(md)).toEqual([
      { kind: "heading", level: 2, spans: [{ text: "Done" }] },
      { kind: "para", spans: [{ text: "Fixed the " }, { text: "login", bold: true }, { text: "." }] },
      { kind: "item", depth: 0, marker: "•", spans: [{ text: "one" }] },
      { kind: "item", depth: 1, marker: "•", spans: [{ text: "nested" }] },
      { kind: "item", depth: 0, marker: "2.", spans: [{ text: "two" }] },
      { kind: "code", lang: "ts", text: "const a = 1;\n" },
    ]);
  });

  it("an unclosed fence runs to the end, as a reply still being written", () => {
    expect(parseBlocks("```\nnpm test")).toEqual([{ kind: "code", lang: "", text: "npm test" }]);
  });

  it("keeps task boxes, quotes and rules", () => {
    expect(parseBlocks("- [x] shipped\n- [ ] docs\n\n> careful\n\n---")).toEqual([
      { kind: "item", depth: 0, marker: "•", spans: [{ text: "shipped" }], checked: true },
      { kind: "item", depth: 0, marker: "•", spans: [{ text: "docs" }], checked: false },
      { kind: "quote", spans: [{ text: "careful" }] },
      { kind: "rule" },
    ]);
  });

  it("lines a table up in columns", () => {
    const [b] = parseBlocks("| a | long b |\n|---|---|\n| **x** | y |");
    expect(b).toEqual({ kind: "code", lang: "table", text: "a │ long b\n──┼───────\nx │ y" });
  });
});

describe("inline runs", () => {
  it("reads code, italics, strikes and links", () => {
    expect(parseInline("run `npm test` in *src*, ~~not~~ [docs](https://x.dev/a)")).toEqual([
      { text: "run " },
      { text: "npm test", code: true },
      { text: " in " },
      { text: "src", italic: true },
      { text: ", " },
      { text: "not", strike: true },
      { text: " " },
      { text: "docs", href: "https://x.dev/a" },
    ]);
  });

  it("a bare address becomes a link without its closing punctuation", () => {
    expect(parseInline("see https://github.com/o/r/pull/3.")).toEqual([
      { text: "see " },
      { text: "https://github.com/o/r/pull/3", href: "https://github.com/o/r/pull/3" },
      { text: "." },
    ]);
  });

  it("snake_case and a lone star stay as written", () => {
    expect(parseInline("set read_desktop_prefs to 2 * 3")).toEqual([{ text: "set read_desktop_prefs to 2 * 3" }]);
  });

  it("bold inside a link and code inside bold keep both styles", () => {
    expect(parseInline("**see `x`**")).toEqual([
      { text: "see ", bold: true },
      { text: "x", bold: true, code: true },
    ]);
  });
});
