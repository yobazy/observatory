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

  it("a menu's rows are never what it printed: while it's up, with its mark lost, or left above a spinner", () => {
    const menu = ["  ⎿  You've hit your session limit · resets 3pm", "", " What do you want to do?", "", " ❯ 1. Stop and wait for limit to reset", "   2. Switch to extra usage", "   3. Switch models", "   4. Upgrade your plan"];
    expect(readLive([...menu, "", " Enter to confirm · Esc to cancel"]).line).toBeNull();
    expect(readLive([...menu.map((l) => l.replace("❯", " ")), "", ...box]).line).toBeNull();
    expect(readLive([...menu, "", "✻ Thinking… (2s · esc to interrupt)", "", ...box])).toEqual({ busy: "Thinking…", took: "2s", line: null });
    // A numbered list it printed is no menu.
    expect(readLive(["● Steps:", "  1. Read the router", "  2. Add the check", "", ...box]).line).toBe("2. Add the check");
  });

  it("a screen with only the input box says nothing", () => {
    expect(readLive(["", ...box, "  ? for shortcuts", ""])).toEqual({ busy: null, took: null, line: null });
    expect(readLive([])).toEqual({ busy: null, took: null, line: null });
  });

  it("leaves off the mark a Mac's Claude Code starts a line with, which iOS draws as an emoji", () => {
    expect(readLive(["⏺ Reading src/garden.ts", "", "✻ Thinking… (4s · esc to interrupt)", "", ...box]).line).toBe("Reading src/garden.ts");
  });

  it("Claude Code's todo list under the spinner isn't what it printed", () => {
    const screen = [
      "● Bash(npm test -- --watch=false)",
      "  ⎿  PASS src/plot04.test.ts (5 tests)",
      "",
      "✻ Running the tests… (38s · esc to interrupt)",
      "  ⎿  ☒ Read the router",
      "     ☐ Add the health check",
      "     ☐ Write its test",
      "",
      ...box,
      "  ? for shortcuts",
    ];
    expect(readLive(screen)).toEqual({ busy: "Running the tests…", took: "38s", line: "PASS src/plot04.test.ts (5 tests)" });
  });

  it("a tip under the spinner isn't what it printed", () => {
    const screen = ["● Read(src/router.ts)", "  ⎿  Read 40 lines", "", "✢ Thinking… (12s · esc to interrupt)", "  ⎿  Tip: Use /memory to edit what Claude remembers", "", ...box];
    expect(readLive(screen)).toEqual({ busy: "Thinking…", took: "12s", line: "Read 40 lines" });
  });

  it("a custom status line under the input box is passed over, with a spinner or without", () => {
    const status = "  Opus 4.1 · garden · main · $0.42";
    const working = ["● Edit(src/health.ts)", "  ⎿  Updated src/health.ts with 12 additions", "", "✶ Editing… (1m · esc to interrupt)", "", ...box, status];
    expect(readLive(working)).toEqual({ busy: "Editing…", took: "1m", line: "Updated src/health.ts with 12 additions" });
    // Between its spinner's frames: nothing working, and still not the status line.
    expect(readLive(["● Edit(src/health.ts)", "  ⎿  Updated src/health.ts with 12 additions", "", ...box, "  ? for shortcuts", status])).toEqual({
      busy: null,
      took: null,
      line: "Updated src/health.ts with 12 additions",
    });
  });

  // Claude Code 2.x with a plugin's status line, as a pc thread showed it:
  // the mode line under it says how to interrupt too.
  const foot = ["─".repeat(33) + " Quick Greeting Hello ─", "❯ ", "─".repeat(56), "  ⚠ workbench: pc ✓ · ctx 69k", "  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ← 2…"];

  it("a mode line that says how to interrupt isn't the spinner, so a plugin's status line isn't what it printed", () => {
    const printed = ["● Bash(npm test)", "  ⎿  PASS src/plot04.test.ts (5 tests)", ""];
    expect(readLive([...printed, "* Unraveling… (1m 9s · ↓ 5.4k tokens)", "  ⎿  Tip: Use /btw to ask a side question", "", ...foot])).toEqual({ busy: "Unraveling…", took: "1m 9s", line: "PASS src/plot04.test.ts (5 tests)" });
    // Between the spinner's frames.
    expect(readLive([...printed, ...foot])).toEqual({ busy: null, took: null, line: "PASS src/plot04.test.ts (5 tests)" });
  });

  it("nor is a foot that says only how to interrupt, as with no mode on", () => {
    const bare = [...foot.slice(0, 4), "  esc to interrupt"];
    const printed = ["● Bash(npm test)", "  ⎿  PASS src/plot04.test.ts (5 tests)", ""];
    expect(readLive([...printed, "✻ Testing… (3s)", "", ...bare])).toEqual({ busy: "Testing…", took: "3s", line: "PASS src/plot04.test.ts (5 tests)" });
    expect(readLive([...printed, ...bare])).toEqual({ busy: null, took: null, line: "PASS src/plot04.test.ts (5 tests)" });
  });

  it("a command that has printed nothing yet has no printed line", () => {
    expect(readLive(["● Read(src/router.ts)", "  ⎿  Read 40 lines", "", "● Bash(npm test)", "  ⎿  Running…", "", "✻ Testing… (3s)", "", ...foot])).toEqual({ busy: "Testing…", took: "3s", line: null });
  });

  it("a 15-item todo list under the spinner still leaves the spinner and what it printed in reach", () => {
    const todos = Array.from({ length: 15 }, (_, i) => `${i === 0 ? "  ⎿  " : "     "}${i < 4 ? "☒" : "☐"} Step ${i + 1} of the plan`);
    const screen = [
      "● Bash(npm test -- --watch=false)",
      "  ⎿  PASS src/plot04.test.ts (5 tests)",
      "",
      "✻ Running the tests… (38s · esc to interrupt)",
      ...todos,
      "",
      ...box,
      "  ? for shortcuts",
    ];
    expect(readLive(screen)).toEqual({ busy: "Running the tests…", took: "38s", line: "PASS src/plot04.test.ts (5 tests)" });
  });

  it("between the spinner's frames a todo list isn't what it printed, and a test runner's ✓ line still is", () => {
    const todos = ["  ⎿  ✔ Read the router", "     ◼ Add the health check", "     ◻ Write its test"];
    const screen = ["● Bash(npx vitest run)", "  ⎿  ✓ src/health.test.ts (3 tests) 12ms", "", ...todos, "", ...box, "  ? for shortcuts"];
    expect(readLive(screen)).toEqual({ busy: null, took: null, line: "✓ src/health.test.ts (3 tests) 12ms" });
  });
});
