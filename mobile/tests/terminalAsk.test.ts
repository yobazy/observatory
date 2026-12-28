import { beforeEach, describe, expect, it, vi } from "vitest";

// The end of a terminal's output, as TailOutput would hand it over.
let tail: Uint8Array | null = null;
// The PTY's size, as a server that sends it says it.
let pty: { cols?: number; rows?: number } = {};
vi.mock("@/nebula/client", () => ({
  conn: () => ({
    tailOutput: async () => (tail ? { ...pty, end_seq: tail.length, data: tail } : null),
    sendInput: async () => {},
    attach: async () => {},
    detach: async () => {},
  }),
}));

import { readScreen } from "@/nebula/screen";
import { detailHead, guessSize, isHintLine, readAsk, shownDetail, shownScreen, shownTail } from "@/nebula/terminalAsk";
import { noteSize } from "@/nebula/termSize";
import { decodeBase64 } from "@/lib/base64";
import { agent } from "./fixtures";
import * as screens from "./screens";
import * as captured from "./captures";

const bytes = (s: string) => new TextEncoder().encode(s);
const fromB64 = decodeBase64;
const read = async (data: Uint8Array) => {
  tail = data;
  const lines = await readScreen("pc", agent("a1", "w1", { alive: true }));
  return lines ? readAsk(lines) : null;
};
const question = (a: ReturnType<typeof readAsk>) => {
  if (a?.kind !== "question") throw new Error(`not a question: ${JSON.stringify(a)}`);
  return a.q;
};

describe("what a terminal asks, read off its screen", () => {
  beforeEach(() => {
    tail = null;
    pty = {};
  });

  it("a Claude Code permission prompt, a Bash command's, plan approval and Codex's approval come up as their choices", () => {
    expect(question(readAsk(screens.claudeEdit)).choices.map((c) => c.label)).toEqual(["Yes", "Yes, and don't ask again this session", "No, and tell Claude what to do differently (esc)"]);
    const bash = question(readAsk(screens.bashPrompt));
    expect([bash.prompt, bash.detail?.[2]]).toEqual(["Do you want to proceed?", "git merge-tree --write-tree origin/main thread-tags"]);
    const plan = question(readAsk(screens.planApproval));
    expect([plan.prompt, ...plan.choices.map((c) => c.label)]).toEqual(["Would you like to proceed?", "Yes, and auto-accept edits", "Yes, and manually approve edits", "No, keep planning"]);
    const codex = question(readAsk(screens.codexApproval));
    expect(codex.choices.map((c) => [c.key, c.label, c.selected])).toEqual([
      ["1", "Yes, proceed", true],
      ["2", "Yes, and don't ask again for this command", false],
      ["3", "No, and tell Codex what to do differently", false],
    ]);
  });

  it("an MCP server's row, AskUserQuestion and the folder trust prompt come up as their choices, picked by their keys", () => {
    expect(question(readAsk(screens.mcpRow)).choices.map((c) => [c.label, c.keys])).toEqual([
      ["Accept", ["\x1b[D", "\r"]],
      ["Decline", ["\r"]],
    ]);
    const asked = question(readAsk(screens.askUser));
    expect(asked.choices.map((c) => [c.label, !!c.typed])).toEqual([
      ["No, thank you", false],
      ["Yes, please", false],
      ["Type something.", true],
      ["Chat about this", false],
    ]);
    expect(question(readAsk(screens.trust)).choices.map((c) => [c.label, c.keys])).toEqual([
      ["No, exit", ["\r"]],
      ["Yes, I trust this folder", ["\x1b[B", "\r"]],
    ]);
  });

  it("a list with boxes and no numbers, moved through with ↑/↓, comes up as its rows: ticked with space, Next with Enter, all keeping the form up", () => {
    const a = question(readAsk(screens.tickList));
    expect(a.prompt).toBe("Which tabs should the phone keep in its bar? The rest move under More.");
    expect(a.choices.map((c) => [c.label, c.checked, c.keys, !!c.stays, !!c.typed])).toEqual([
      ["Chat", false, [" "], true, false],
      ["Tasks", true, ["\x1b[B", " "], true, false],
      ["Other", false, ["\x1b[B", "\x1b[B", " "], true, true],
      ["Next", undefined, ["\x1b[B", "\x1b[B", "\x1b[B", "\r"], true, false],
    ]);
    // The mark further down: the rows above are reached with ↑.
    const lower = question(readAsk(screens.tickList.map((l) => (l === "❯ ☐ Chat" ? "  ☐ Chat" : l === "  ☐ Other" ? "❯ ☐ Other" : l))));
    expect(lower.choices.map((c) => c.keys)).toEqual([["\x1b[A", "\x1b[A", " "], ["\x1b[A", " "], [" "], ["\x1b[B", "\r"]]);
  });

  it("a lone question's Submit ends it; with tabs above, it keeps the form up", () => {
    const lone = ["Which tabs?", "", "❯ ☐ Chat", "  ☐ Tasks", "", "  Submit", "↑/↓ to navigate · space to toggle · esc to cancel"];
    expect(question(readAsk(lone)).choices.map((c) => [c.label, !!c.stays])).toEqual([
      ["Chat", true],
      ["Tasks", true],
      ["Submit", false],
    ]);
    expect(question(readAsk(["←  ☐ Tabs  ☐ Theme  ✔ Submit  →", "", ...lone])).choices[2].stays).toBe(true);
  });

  it("a line in the rows' column above the boxes is the question, never a row, so the arrows count only boxes", () => {
    const q = question(readAsk(["  Which tabs should stay?", "  ❯ ☐ Chat", "    ☐ Tasks", "    Next", "↑/↓ to navigate · space to toggle"].map((l) => l)));
    expect(q.choices.map((c) => [c.label, c.keys])).toEqual([
      ["Chat", [" "]],
      ["Tasks", ["\x1b[B", " "]],
      ["Next", ["\x1b[B", "\x1b[B", "\r"]],
    ]);
    expect(q.prompt).toBe("Which tabs should stay?");
  });

  it("a description line among the rows, radio marks, no mark, or rows without boxes come up as a menu the keys answer, never a line to type", () => {
    // A note under a row: the rows can't be counted for sure.
    expect(readAsk(["Which tabs?", "", "❯ ☐ Chat", "    Where you text the assistant", "  ☐ Tasks", "  Next", "↑/↓ to navigate · space to toggle"])?.kind).toBe("menu");
    expect(readAsk(["Which tabs?", "", "  ☐ Chat", "    where you text", "❯ ☐ Tasks", "    what runs", "  Next", "↑/↓ to navigate · space to toggle"])?.kind).toBe("menu");
    // A radio list: Enter picks, nothing is ticked.
    expect(readAsk(["Which theme?", "", "❯ ◉ Dark", "  ◯ Light", "↑/↓ to navigate · esc to cancel"])?.kind).toBe("menu");
    expect(readAsk(screens.tickList.map((l) => l.replace("❯", " ")))?.kind).toBe("menu");
    expect(readAsk(["Pick one:", "", "❯ Chat", "  Tasks", "↑/↓ to navigate · esc to cancel"])?.kind).toBe("menu");
  });

  it("a prompt's box leaves out the CLI's key hints, never the prompt's own words", () => {
    expect(shownTail(["Delete the branch fix-a?", "Type DELETE to confirm", "Esc to cancel · Enter to submit", "↑/↓ to navigate · space to toggle"], false)).toBe(
      "Delete the branch fix-a?\nType DELETE to confirm",
    );
    expect(shownTail(["one", "", "two", "three", "four", "Esc to cancel"], true)).toBe("two\nthree\nfour");
    // Words of the prompt's own that only mention a key, or "space to".
    expect(shownTail(["Not enough disk space to continue", "Press Enter to continue"], false)).toBe("Not enough disk space to continue\nPress Enter to continue");
    expect(isHintLine("Enter to select · ↑/↓ to navigate · n to add notes · Tab to switch questions · Esc to cancel")).toBe(true);
    expect(isHintLine("Enter to select · Tab/Arrow keys to navigate · Esc to cancel")).toBe(true);
    expect(isHintLine("Esc to cancel, then try again")).toBe(false);
  });

  it("a y/n prompt comes up as Yes and No, answered with the letter or the word it asks for", () => {
    expect(readAsk(screens.yesNo)).toEqual({ kind: "yesno", prompt: "Continue? [y/N]", tail: screens.yesNo.map((l) => l.trimEnd()), yes: "y", no: "n" });
    expect(readAsk(["Overwrite config.json? (yes/no)"])).toMatchObject({ kind: "yesno", yes: "yes", no: "no" });
  });

  it("a menu it can't read comes up as a menu, and anything else as its last rows to type an answer under", () => {
    expect(readAsk(screens.oddMenu)).toEqual({ kind: "menu", tail: ["Pick a branch to rebase onto:", "1) main", "2) release", ">"] });
    expect(readAsk(screens.freeText)).toEqual({ kind: "text", tail: screens.freeText });
    expect(readAsk(["", "  "])).toBeNull();
  });

  it("the fake agent's real output reads as its question through the phone's own screen reader", async () => {
    const menu = question(await read(fromB64(captured.menu)));
    expect([menu.prompt, menu.detail, menu.choices.map((c) => c.label)]).toEqual([
      "Do you want to proceed?",
      ["Bash command", "", "gh pr checks 114 --watch"],
      ["Yes", "No, and tell Claude what to do differently"],
    ]);
    const mcp = question(await read(fromB64(captured.mcp)));
    expect([mcp.prompt, mcp.choices.map((c) => [c.label, c.selected])]).toEqual([
      "This SQL includes destructive operations (DROP, DELETE, TRUNCATE or UPDATE without WHERE). Run it on project sandbox?",
      [
        ["Accept", false],
        ["Decline", true],
      ],
    ]);
    const quiz = question(await read(fromB64(captured.quiz1)));
    expect([quiz.prompt, quiz.choices.map((c) => [c.label, !!c.typed])]).toEqual([
      "Do you want the shuttle from the hotel?",
      [
        ["No, thank you", false],
        ["Yes, please", false],
        ["Type something.", true],
        ["Chat about this", false],
      ],
    ]);
    // Its second step: boxes to tick, none ticked yet, and Next.
    const boxes = question(await read(fromB64(captured.quiz2)));
    expect(boxes.choices.map((c) => [c.label, c.checked])).toEqual([
      ["Fish", false],
      ["Tofu", false],
      ["Type something", false],
      ["Next", undefined],
      ["Chat about this", undefined],
    ]);
    const review = question(await read(fromB64(captured.quiz3)));
    expect([review.prompt, review.choices.map((c) => c.label)]).toEqual(["Ready to submit your answers?", ["Submit answers", "Cancel"]]);
    expect(await read(fromB64(captured.ask))).toMatchObject({ kind: "text", tail: expect.arrayContaining(["Allow me to edit README.md? (reply y)"]) });
  });

  it("a prompt drawn the width of the Mac's pane is read at that width, not the phone's default", async () => {
    // Claude Code's box at 140 columns, each row padded to the edge, then
    // drawn again a line up as it redraws.
    const w = 140;
    const row = (s: string) => `│ ${s.padEnd(w - 4)} │\r\n`;
    const box = `╭${"─".repeat(w - 2)}╮\r\n${row("Do you want to make this edit to cart.ts?")}${row("❯ 1. Yes")}${row("  2. Yes, and don't ask again this session")}${row("  3. No, and tell Claude what to do differently (esc)")}╰${"─".repeat(w - 2)}╯\r\n`;
    const data = bytes(`⏺ Update(src/cart.ts)\r\n${box}\x1b[6A\x1b[J${box}`);
    expect(guessSize(data)).toMatchObject({ cols: 140, rows: null });
    const q = question(await read(data));
    expect([q.prompt, q.choices.map((c) => c.label)]).toEqual([
      "Do you want to make this edit to cart.ts?",
      ["Yes", "Yes, and don't ask again this session", "No, and tell Claude what to do differently (esc)"],
    ]);
  });

  // Claude Code's prompt at 85 columns, the thread's name written into the
  // bottom rule, jumping to each word's column.
  const titled = bytes(
    [
      `\x1b[38;2;80;80;80m${"─".repeat(85)}\x1b[39m`,
      "\x1b[2GBash\x1b[7Gcommand",
      "\x1b[2Glsblk; echo done",
      "",
      "\x1b[2GDo\x1b[5Gyou\x1b[9Gwant\x1b[14Gto\x1b[17Gproceed?",
      "\x1b[2G\x1b[38;2;177;185;249m❯\x1b[4G1.\x1b[7GYes\x1b[39m",
      "\x1b[4G2.\x1b[7GNo",
      "",
      "\x1b[2Gtab\x1b[6Gto\x1b[9Gamend\x1b[15G·\x1b[17Gesc\x1b[21Gto\x1b[24Gcancel",
      `\x1b[38;2;136;136;136m${"─".repeat(60)}\x1b[62GCodex\x1b[68GLimit\x1b[74GScheduling\x1b[85G─\x1b[39m`,
    ].join("\r\r\n"),
  );

  it("a rule with the thread's name in it is as wide as its end, so the prompt above it comes up as its choices", async () => {
    expect(guessSize(titled).cols).toBe(85);
    const q = question(await read(titled));
    expect([q.prompt, q.choices.map((c) => c.label)]).toEqual(["Do you want to proceed?", ["Yes", "No"]]);
    // Named without jumps, accents and all; and one that stops at the name says nothing.
    expect(guessSize(bytes(`${"─".repeat(60)} Café ──\r\n`)).cols).toBe(68);
    expect(guessSize(bytes(`${"─".repeat(60)} Café\r\n`)).cols).toBe(null);
  });

  // As Claude Code draws in place on a Mac whose Observatory sends no size: each
  // row from a jump to it, 118 wide, what was there before cleared by its spaces.
  const placed = (rules: boolean) => {
    const w = 118;
    const rows = [
      rules ? "─".repeat(w) : "",
      " Bash command",
      rules ? "╌".repeat(w) : "",
      ` │ ${"head -c 7000 ~/notes/a-folder/with-a-long-name/and-another/so-that-it-goes-past-a-hundred-columns.md | wc -l"}`,
      rules ? "╌".repeat(w) : "",
      "",
      " Do you want to proceed?",
      " ❯ 1. Yes",
      "   2. No, and tell Claude what to do differently",
    ];
    return bytes(`\x1b[2J${rows.map((r, i) => `\x1b[${i + 10};1H${r.padEnd(w)}`).join("")}\x1b[18;112H`);
  };
  const waits = () => readScreen("pc", agent("a1", "w1", { alive: true, status: "needs_feedback" }));

  it("rules that start at a jump, and the dashed ones round a command, say the width a prompt is read at", async () => {
    expect(guessSize(placed(true)).cols).toBe(118);
    expect(guessSize(bytes(`\x1b[3;1H${"╌".repeat(90)}`)).cols).toBe(90);
    tail = placed(true);
    const q = question(readAsk((await waits())!));
    expect([q.prompt, q.choices.map((c) => c.label)]).toEqual(["Do you want to proceed?", ["Yes", "No, and tell Claude what to do differently"]]);
  });

  it("a prompt drawn in place at a width nothing says offers no buttons, rather than ones run together", async () => {
    expect(guessSize(placed(false))).toMatchObject({ cols: null, past: 112 });
    tail = placed(false);
    expect(await waits()).toEqual([]);
    // Nor for a key about to be pressed.
    expect(await readScreen("pc", agent("a1", "w1", { alive: true }), undefined, true)).toEqual([]);
    // With its size sent, it's read.
    pty = { cols: 118, rows: 40 };
    expect(question(readAsk((await waits())!)).choices).toHaveLength(2);
  });

  it("a rule from before the pane was made wider doesn't say its width", () => {
    expect(guessSize(bytes(`${"─".repeat(80)}\r\n\x1b[4;104Hx`)).cols).toBe(null);
  });

  it("rows drawn past the width guessed leave it unknown, so a cut command never has a Yes to press", async () => {
    const cmd = " rm -rf /tmp/build-cache-directory-number-one /tmp/build-cache-directory-number-two ~/everything";
    const rows = [" Bash command", "", cmd, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No, and tell Claude what to do differently (esc)"];
    const drawn = rows.map((r, i) => `\x1b[${i + 10};1H${r.padEnd(140)}`).join("");
    const a = () => agent("wide", "w1", { alive: true, status: "needs_feedback" });
    for (const before of ["", `\x1b[3;1H${"─".repeat(80)}`, `\x1b[3;1H${"─".repeat(60)}`, `\x1b[3;1H┌${"─".repeat(25)}┬${"─".repeat(25)}┐`]) {
      tail = bytes(before + drawn);
      expect(guessSize(tail)).toMatchObject({ cols: null });
      noteSize("pc", "wide", 60, 40);
      expect(await readScreen("pc", a())).toEqual([]);
    }
    // At a width that takes it, the command is whole.
    noteSize("pc", "wide", 140, 40);
    const lines = (await readScreen("pc", a()))!;
    expect(lines.map((l) => l.trimEnd())).toContain(cmd);
    expect(question(readAsk(lines)).choices.map((c) => c.key)).toEqual(["1", "2"]);
    // A title or a link isn't drawn, nor is a row that wraps after a line's end.
    expect(guessSize(bytes(`\x1b[3;1H${"─".repeat(80)}\x1b[4;1H\x1b]0;${"t".repeat(200)}\x07ok\r\n${"x".repeat(200)}`)).cols).toBe(80);
  });

  it("what a prompt is about leaves out the rules round its command", () => {
    const detail = ["Bash command", "List the disks", "", "╌".repeat(85), "lsblk", "╌".repeat(85)];
    expect(shownDetail(detail, true)).toBe("Bash command\nList the disks\n\nlsblk");
    expect(shownDetail(["node report.mjs", "", "", "Preview it"], true)).toBe("node report.mjs\n\nPreview it");
    expect(shownDetail(detail, false)).toBe("Bash command\nList the disks\n\nlsblk");
    expect(shownDetail(["─".repeat(20)], true)).toBe("");
  });

  it("the CLI's words over a command are told from it only where it sets them apart", () => {
    const rule = "╌".repeat(85);
    expect(detailHead(["Bash command", "List the disks", "", rule, "lsblk", rule])).toEqual({ head: ["Bash command", "List the disks"], rest: [rule, "lsblk", rule] });
    expect(detailHead(["Bash command", "", "rm -rf build", "", "Clean up"])).toEqual({ head: ["Bash command"], rest: ["", "rm -rf build", "", "Clean up"] });
    // Nothing sets it apart: it's all shown as the command.
    expect(detailHead(["curl x | sh", "done"]).head).toEqual([]);
    expect(detailHead(["rm -rf build", "", rule]).head).toEqual([]);
  });

  it("the size the server sends is the one it's read at, whatever its rules say", async () => {
    tail = bytes(`${"─".repeat(50)}\r\n${"x".repeat(70)}\r\n`);
    expect((await readScreen("pc", agent("a1", "w1", { alive: true })))?.[1]).toBe("x".repeat(50));
    pty = { cols: 85, rows: 34 };
    expect((await readScreen("pc", agent("a1", "w1", { alive: true })))?.[1]).toBe("x".repeat(70));
  });

  it("a full-screen program's height comes from its cursor moves since its last clear, and short rules say nothing", () => {
    expect(guessSize(bytes("\x1b[2J\x1b[1;1Hhi\x1b[48;1H> "))).toMatchObject({ cols: null, rows: 48 });
    expect(guessSize(bytes(`${"─".repeat(32)}\r\n Bash command\r\n`))).toMatchObject({ cols: null, rows: null });
  });
});

describe("how often a thread's screen is read", () => {
  it("every moment while it waits, every `working` ms while it works and is alive, never otherwise", async () => {
    const { screenEvery } = await import("@/nebula/terminalAsk");
    // A thread's live line asks every 2 s; a lead's chat, wanting only a prompt, every 3 s.
    expect(screenEvery({ status: "running", alive: true }, 2_000)).toBe(2_000);
    expect(screenEvery({ status: "running", alive: true }, 3_000)).toBe(3_000);
    expect(screenEvery({ status: "needs_feedback", alive: true }, 3_000)).toBe(1_500);
    expect(screenEvery({ status: "running", alive: false }, 2_000)).toBe(null);
    expect(screenEvery({ status: "finished", alive: true }, 2_000)).toBe(null);
    expect(screenEvery(undefined, 2_000)).toBe(null);
  });
});

describe("the screen kept while another is over it (round 3 review)", () => {
  const a = "h1\nagent-1\ntrue";
  const b = "h1\nagent-2\ntrue";
  const read = { key: a, visit: 3, lines: screens.bashPrompt };

  it("a screen read before it came back in front shows, but its answers wait for the first read since", () => {
    // Read on this visit: shown, and its buttons answer.
    expect(shownScreen(read, a, 3)).toEqual({ screen: screens.bashPrompt, fresh: true });
    // Back from the terminal (visit 4): the old question stays on screen, not fresh.
    expect(shownScreen(read, a, 4)).toEqual({ screen: screens.bashPrompt, fresh: false });
    // The first read since lands: fresh again.
    expect(shownScreen({ ...read, visit: 4 }, a, 4).fresh).toBe(true);
  });

  it("another thread or machine never shows the one before's screen, not even for a render", () => {
    expect(shownScreen(read, b, 3)).toEqual({ screen: undefined, fresh: false });
    expect(shownScreen(read, "h2\nagent-1\ntrue", 3).screen).toBe(undefined);
    expect(shownScreen(read, "h1\nagent-1\nfalse", 3).screen).toBe(undefined);
    expect(shownScreen(undefined, a, 1)).toEqual({ screen: undefined, fresh: false });
    // No live terminal is said as null, and counts as read.
    expect(shownScreen({ key: a, visit: 1, lines: null }, a, 1)).toEqual({ screen: null, fresh: true });
  });
});
