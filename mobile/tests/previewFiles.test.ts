import { describe, expect, it } from "vitest";
import { commentPrompt, type MockComment } from "@shared/nebula/commentText";
import { blockWords, parseBlocks } from "@/lib/markdown";
import { blockTarget, commentKind, kindOf, lineTarget, mentionsIn, pageTarget, parseCsv, recipientFor, rowTarget, spotTarget, threadFiles } from "@/nebula/previewFiles";
import { agent, worktree } from "./fixtures";

const reply = (n: number, at: number, text: string) => ({ n, kind: "claude", text, at, steps: [] });

describe("a thread's files to preview", () => {
  const entries = [
    { n: 0, kind: "you", text: "make the checkout mockup", at: 100, steps: [] },
    { n: 1, kind: "steps", text: "", at: 110, steps: [{ tool: "Write", target: "/w/shop/mockups/checkout.html" }, { tool: "Edit", target: "/w/shop/src/cart.ts" }, { tool: "Bash", target: "ls shots/old.png" }] },
    reply(2, 120, "The mockup is at `mockups/checkout.html`, the shot at /w/shop/shots/home.png:1 and notes in ~/notes/plan.md. The code is in src/cart.ts."),
    reply(3, 200, "Updated `mockups/checkout.html` again, and wrote docs/flow.md and data/prices.csv."),
  ];

  it("reads the previewable files replies name and steps wrote, not code or commands", () => {
    expect(mentionsIn(entries).map((m) => [m.n, m.path])).toEqual([
      [1, "/w/shop/mockups/checkout.html"],
      [2, "mockups/checkout.html"],
      [2, "/w/shop/shots/home.png"],
      [2, "~/notes/plan.md"],
      [3, "mockups/checkout.html"],
      [3, "docs/flow.md"],
      [3, "data/prices.csv"],
    ]);
  });

  it("the strip is newest first, once each, with what it opened, and each reply keeps its own chips", () => {
    const resolved = {
      "/w/shop/mockups/checkout.html": "/w/shop/mockups/checkout.html",
      "mockups/checkout.html": "/w/shop/mockups/checkout.html",
      "/w/shop/shots/home.png": "/w/shop/shots/home.png",
      "~/notes/plan.md": "/home/me/notes/plan.md",
      "docs/flow.md": null,
      "data/prices.csv": "/w/shop/data/prices.csv",
    };
    const f = threadFiles(mentionsIn(entries), resolved, [
      { path: "/w/shop/shots/new.png", at: 150_000 },
      { path: "/w/shop/src/cart.ts", at: 300_000 },
    ]);
    expect(f.all).toEqual(["/w/shop/data/prices.csv", "/w/shop/mockups/checkout.html", "/w/shop/shots/new.png", "/home/me/notes/plan.md", "/w/shop/shots/home.png"]);
    expect(f.byEntry).toEqual({
      1: ["/w/shop/mockups/checkout.html"],
      2: ["/w/shop/mockups/checkout.html", "/w/shop/shots/home.png", "/home/me/notes/plan.md"],
      3: ["/w/shop/mockups/checkout.html", "/w/shop/data/prices.csv"],
    });
  });

  it("kinds are preview.rs's", () => {
    expect(["a.HTM", "b.mdx", "c.JPEG", "d.mov", "e.pdf", "f.tsv", "g.ts"].map(kindOf)).toEqual(["html", "markdown", "image", "video", "pdf", "csv", "text"]);
  });

  it("comments go to the thread it came from, else the newest live thread in that checkout", () => {
    const worktrees = { w1: { ...worktree("w1", "p1"), path: "/w/shop" }, w2: { ...worktree("w2", "p1", "b"), path: "/w/shop-b" } };
    const agents = {
      a1: agent("a1", "w1", { status_changed_at: 100 }),
      a2: agent("a2", "w1", { status_changed_at: 300 }),
      a3: agent("a3", "w2", { status_changed_at: 900 }),
      old: agent("old", "w1", { archived: true, status_changed_at: 999 }),
    };
    expect(recipientFor("/w/shop/x.png", agents, worktrees, "a1")?.id).toBe("a1");
    expect(recipientFor("/w/shop/x.png", agents, worktrees)?.id).toBe("a2");
    expect(recipientFor("/w/shop/x.png", agents, worktrees, "old")?.id).toBe("a2");
    expect(recipientFor("/elsewhere/x.png", agents, worktrees)).toBeNull();
  });
});

describe("comments on a preview", () => {
  const c = (target: MockComment["target"], note: string): MockComment => ({ id: note, target, note });

  it("a spot on a picture, a doc's blocks, a line and a row make the desktop's prompt", () => {
    expect(spotTarget(0.4, 1.3)).toEqual({ selector: "", tag: "img", text: "", at: { x: 0.4, y: 1 } });
    expect(commentPrompt("/w/shop/shots/home.png", commentKind("image"), [c(spotTarget(0.4, 0.25), "make the button bigger")])).toBe(
      "Notes on the picture at /w/shop/shots/home.png. Please take these into account:\n\n1. The spot 40% across, 25% down the picture: make the button bigger",
    );
    // Each table by its own words, so a pin and a comment are about one of them.
    const tables = parseBlocks("| Item | Price |\n|---|---|\n| Shirt | 88 |\n\nAnd\n\n| Item | Price |\n|---|---|\n| Scarf | 20 |").filter((b) => b.kind === "table");
    expect(tables.map((b) => blockTarget({ kind: b.kind, text: blockWords(b) }))).toEqual([
      { selector: "", tag: "table", text: "Item · Price Shirt · 88" },
      { selector: "", tag: "table", text: "Item · Price Scarf · 20" },
    ]);
    const doc = [
      c(blockTarget({ kind: "heading", level: 2, text: "What changed" }), "say why"),
      c(blockTarget({ kind: "para", text: "x".repeat(100) }), "shorter"),
      c(lineTarget(12, "  const total = a + b;"), "round it"),
      c(rowTarget(["Linen shirt", "88"]), "price is 90"),
    ];
    expect(commentPrompt("/w/shop/docs/flow.md", commentKind("markdown"), doc)).toBe(
      [
        "Feedback on the doc at /w/shop/docs/flow.md. Please make these changes in that file:",
        "",
        '1. The heading "What changed": say why',
        `2. The paragraph "${"x".repeat(77)}…": shorter`,
        '3. The line 12 "const total = a + b;": round it',
        '4. The table row "Linen shirt · 88": price is 90',
      ].join("\n"),
    );
  });

  it("a page's pick is checked again before it's a target, and anything else isn't one", () => {
    const t = pageTarget({ observatory: true, type: "pick", selector: "main > .card .btn", tag: "div", text: "Pay $128.00", attrs: { class: "btn", "data-token": "secret-abc" } });
    expect(t?.selector).toBe("main > .card .btn");
    expect(t?.tag).toBe("div");
    expect(t?.text).toBe("Pay $128.00");
    expect(pageTarget({ observatory: true, type: "ready" })).toBeNull();
    expect(pageTarget("pick")).toBeNull();
    expect(commentPrompt("/w/m.html", commentKind("html"), [c(t!, "make it green")]).split("\n")[2]).toBe('1. The <div> "Pay $128.00" (main > .card .btn): make it green');
  });

  it("a CSV's quoted cells, commas, doubled quotes and line ends read right", () => {
    expect(parseCsv('name,price,note\r\n"Shirt, linen",88,"says ""hi"""\nTote,32,\n')).toEqual([
      ["name", "price", "note"],
      ["Shirt, linen", "88", 'says "hi"'],
      ["Tote", "32", ""],
    ]);
    expect(parseCsv("a\tb\n1\t2", true)).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});
