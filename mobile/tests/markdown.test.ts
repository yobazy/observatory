import { describe, expect, it } from "vitest";
import { columnWidths } from "@/lib/tableWidths";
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

  it("reads a table's head, cells and the columns on the right", () => {
    expect(parseBlocks("| a | n |\n|---|--:|\n| **x** | 1 |\n| p \\| q | |")).toEqual([
      {
        kind: "table",
        head: [[{ text: "a" }], [{ text: "n" }]],
        rows: [
          [[{ text: "x", bold: true }], [{ text: "1" }]],
          [[{ text: "p | q" }], []],
        ],
        right: [false, true],
      },
    ]);
    expect(parseBlocks("| a | b |")).toMatchObject([{ kind: "table", head: [], rows: [[[{ text: "a" }], [{ text: "b" }]]] }]);
  });

  it("gives a column the room its longest cell needs, up to a point", () => {
    const widths = columnWidths([[[{ text: "a" }], [{ text: "Rounding" }]], [[], [{ text: "w".repeat(200) }]]]);
    expect(widths).toEqual([48, 210]);
    expect(columnWidths([[[{ text: "Rounding" }]]], 2)[0]).toBeGreaterThan(columnWidths([[[{ text: "Rounding" }]]])[0]);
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
