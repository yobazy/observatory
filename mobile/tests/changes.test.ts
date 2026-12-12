import { describe, expect, it, vi } from "vitest";

vi.mock("@/nebula/client", () => ({ invoke: async () => null }));

import { filesOf } from "@/nebula/changes";

describe("a checkout's changes", () => {
  it("reads git's patch and the untracked files into one list by path", () => {
    const patch = [
      "diff --git a/src/z.ts b/src/z.ts",
      "index 1..2 100644",
      "--- a/src/z.ts",
      "+++ b/src/z.ts",
      "@@ -1,2 +1,2 @@",
      " keep",
      "-old",
      "+new",
    ].join("\n");
    const files = filesOf({ patch, untracked: [{ path: "notes/a.md", text: "one\ntwo\n", size: 8 }], truncated: false, against: "HEAD" });
    expect(files.map((f) => [f.path, f.status, f.insertions, f.deletions])).toEqual([
      ["notes/a.md", "untracked", 2, 0],
      ["src/z.ts", "modified", 1, 1],
    ]);
    expect(files[1].hunks[0].lines.map((l) => [l.kind, l.old, l.new])).toEqual([
      ["ctx", 1, 1],
      ["del", 2, null],
      ["add", null, 2],
    ]);
  });
});
