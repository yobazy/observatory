import { describe, expect, it } from "vitest";
import { readLive } from "@/nebula/liveLine";

const box = ["╭──────────────────────────────────────────────╮", "│ >                                            │", "╰──────────────────────────────────────────────╯"];

describe("a working thread's live line, read off its terminal", () => {
  it("Claude Code running a command: its spinner with the time, and the last line printed above the box", () => {
    const screen = [
      "● Read(src/garden.ts)",
      "  ⎿  Read 96 lines",
      "● Bash(npm test -- --watch=false)",
      "  ⎿  PASS src/plot03.test.ts (4 tests)",
      "     PASS src/plot04.test.ts (5 tests)",
      "",
      "✻ Running the tests… (1m 3s · ↓ 1.2k tokens · esc to interrupt)",
      "",
      ...box,
      "  ⏵⏵ accept edits on (shift+tab to cycle)",
    ];
    expect(readLive(screen)).toEqual({ busy: "Running the tests…", took: "1m 3s", line: "PASS src/plot04.test.ts (5 tests)" });
  });

  it("a tool call with nothing printed yet reads as the call", () => {
    const screen = ["● I'll look at the router first.", "", "● Read(src/router.ts)", "", "✶ Pondering… (4s · esc to interrupt)", ...box, "  ? for shortcuts"];
    expect(readLive(screen)).toEqual({ busy: "Pondering…", took: "4s", line: "Read(src/router.ts)" });
  });

  it("Codex's working line, and what you've typed but not sent isn't read as its output", () => {
    const screen = ["• Ran cargo build", "  └ Compiling garden v0.1.0", "", "• Working (12s • esc to interrupt)", "", "› also check the docs", "", "  ⏎ send   ⌃J newline   ⌃T transcript   ⌃C quit   38% context left"];
    expect(readLive(screen)).toEqual({ busy: "Working", took: "12s", line: "Compiling garden v0.1.0" });
  });

  it("a spinner cut short by a narrow screen still counts, and a long line is cut", () => {
    const long = "x".repeat(200);
    expect(readLive([long, "✻ Thinking…"])).toEqual({ busy: "Thinking…", took: null, line: `${"x".repeat(159)}…` });
  });

  it("a screen with only the input box says nothing", () => {
    expect(readLive(["", ...box, "  ? for shortcuts", ""])).toEqual({ busy: null, took: null, line: null });
    expect(readLive([])).toEqual({ busy: null, took: null, line: null });
  });
});
