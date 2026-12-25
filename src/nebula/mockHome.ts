// The browser preview's threads for Home's Decide and Resume, with
// localStorage "mock.home" set: "1" for the questions, with "prompt" one in a
// terminal too. "mock.home.asks" = "2" revises the homepage question, and
// "mock.home.send" = "fail" or "lost" has a message not go, or leave no trace
// (mockArrival.ts). Never loaded in the app.
import type { Agent, AgentStatus } from "./types";
import type { Transcript } from "./transcript";
import { withArrival } from "./mockArrival";

type Make = (id: string, worktree: string, name: string, status: AgentStatus, ago: number, prompts: string[], extra?: Partial<Agent>) => Agent;
const flag = (key: string) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};

const ASKED: Record<string, string> = {
  "home-page": "show me two directions for the studio homepage",
  "home-footer": "simplify the footer",
  "home-cart": "rewrite the empty cart",
  "home-logo": "try a few marks for the design system",
  "home-switcher": "make the project switcher usable by keyboard",
};

export const HOME_AGENTS = (agent: Make): Agent[] =>
  !flag("mock.home")
    ? []
    : [
        agent("home-page", "wm0", "Homepage", "finished", 200, [ASKED["home-page"]]),
        agent("home-footer", "wm0", "Footer", "finished", 90, [ASKED["home-footer"]]),
        agent("home-cart", "w0", "Empty Cart", "finished", 190, [ASKED["home-cart"]]),
        agent("home-logo", "wm4", "Logo Marks", "finished", 180, [ASKED["home-logo"]]),
        agent("home-switcher", "wm4", "Project Switcher", "finished", 170, [ASKED["home-switcher"]]),
        ...(flag("mock.home") === "prompt" ? [agent("home-prompt", "w0", "Release Notes", "needs_feedback", 160, ["publish the release notes"])] : []),
      ];

const PAGE =
  "**Two homepage directions are ready to compare.**\n\n**Goal:** Show Baz's work quickly and make the studio feel distinctive.\n\nA: `/tmp/studio/homepage-editorial.png`\nB: `/tmp/studio/homepage-minimal.png`\n\n**Needs you**\n1. Which homepage direction should we develop?  A Editorial: big type, one project at a time · B Minimal: a quiet grid of all the work\n\nI'd pick **1A**: it says more about the studio, but the grid is quicker to scan.\n\n**🟠 Keep open:** waiting on your pick.";
const SAID: Record<string, () => string> = {
  "home-page": () => (flag("mock.home.asks") === "2" ? PAGE.replace("B Minimal: a quiet grid of all the work", "B Dense: every project on one screen") : PAGE),
  "home-footer": () =>
    "**The footer has two layouts.**\n\nA: `/tmp/studio/footer-one-line.png`\nB: `/tmp/studio/gone/footer-columns.png`\n\n**Needs you**\n1. Which footer?  A One line · B Three columns\n\n**🟠 Keep open:** waiting on your pick.",
  "home-cart": () =>
    "**The empty cart has new words.**\n\n✅ Tests pass · 🟠 Not committed\n\n**Needs you**\n1. How should it greet people?  A Plain: “Your cart is empty” · B Warm: “Nothing here yet. Have a look around”\n2. Show best sellers under it?  A Yes: four, from the last month · B No: only a button back to the shop\n\n**🟠 Keep open:** not committed yet.",
  "home-logo": () => "**Two marks, drawn at 32px and 256px.**\n\n`/tmp/ds/mark-one.png`\n`/tmp/ds/mark-two.png`\n\n**Needs you**\n1. Which mark?  A The knot · B The stamp\n\n**🟠 Keep open:** waiting on your pick.",
  "home-switcher": () => "**The switcher moves with the arrow keys now.**\n\nThe preview is `/tmp/ds/switcher-preview.png`.\n\nNext step: test dragging across the screen edge\n\n**✅ Safe to close.**",
};

/** Only these threads, when they're what's being looked at. */
export const homeOnly = (all: Agent[]): Agent[] => (flag("mock.home") ? all.filter((a) => a.id.startsWith("home-")) : all);

export function homeRead(id: string): Transcript | null {
  const said = SAID[id];
  if (!said) return null;
  const at = Math.floor(Date.now() / 1000) - 200 * 60;
  const entries: Transcript["entries"] = [
    { n: 0, kind: "you", text: "Set up the brand first. Serif or sans?", at, steps: [] },
    { n: 1, kind: "claude", text: "**Both are set.**\n\n**Needs you**\n1. Serif or sans for headings?  A Serif · B Sans", at, steps: [] },
    { n: 2, kind: "you", text: "1 B", at, steps: [] },
    { n: 3, kind: "claude", text: "**Headings are in the sans.**", at, steps: [] },
    { n: 4, kind: "you", text: ASKED[id], at, steps: [] },
    { n: flag("mock.home.asks") === "2" && id === "home-page" ? 7 : 5, kind: "claude", text: said(), at, steps: [] },
  ];
  // Only what you sent: these threads don't answer back.
  const all = withArrival(id, entries);
  return { entries: all.slice(0, entries.length + 1), dropped: 0 };
}
