// The browser preview's thread for the Read view's steps (mockReads.ts,
// `localStorage["mock.reader"] = "steps"`): a turn Stop cut short, then one
// with a long command output, a failed lint, an MCP call and a PR it opened.
// "working" adds a third turn still under way, five runs of steps long, for
// the "› N earlier steps" fold (and makes the thread a running one, mock.ts).
// The same turns scripts/fake-steps.py logs for the sandbox, as
// transcript.rs reads them. Nothing here runs in the app.
import type { Entry } from "./transcript";

export function stepsThread(root: string, nowSec: number): Entry[] {
  const at = (ago: number) => nowSec - ago;
  const ms = (ago: number) => (nowSec - ago) * 1000;
  return [
    { n: 0, kind: "you", text: "run the slow check", at: at(120), steps: [] },
    {
      n: 1,
      kind: "steps",
      text: "",
      at: at(118),
      steps: [
        { tool: "Read", target: `${root}/README.md`, ok: true, id: "toolu_r1" },
        { tool: "Bash", target: "npm run e2e", ok: false, id: "toolu_s1", interrupted: true, startMs: ms(118), endMs: ms(111) },
      ],
    },
    { n: 2, kind: "stopped", text: "", at: at(111), steps: [] },
    { n: 3, kind: "you", text: "fix the cart total and open a PR", at: at(100), steps: [] },
    { n: 4, kind: "claude", text: "Running the checks first.", at: at(98), steps: [] },
    {
      n: 5,
      kind: "steps",
      text: "",
      at: at(97),
      steps: [
        { tool: "Bash", target: "npm test", ok: true, id: "toolu_t1", exit: 0, startMs: ms(97), endMs: ms(79) },
        {
          tool: "Bash",
          target: "npm run lint",
          ok: false,
          id: "toolu_l1",
          exit: 1,
          startMs: ms(97),
          endMs: ms(90),
          detail: "> storefront@1.0.0 lint\n> eslint src\n\nsrc/cart.ts\n  12:5  error  'total' is never reassigned. Use 'const' instead  prefer-const\n\n1 problem (1 error, 0 warnings)",
        },
        { tool: "mcp__github__get_issue", target: "", ok: true, id: "toolu_m1" },
      ],
    },
    { n: 6, kind: "claude", text: "Lint has one complaint, a style rule. Opening the PR with it noted.", at: at(76), steps: [] },
    {
      n: 7,
      kind: "steps",
      text: "",
      at: at(75),
      steps: [
        {
          tool: "Bash",
          target: "git push -u origin HEAD && gh pr create --fill",
          ok: true,
          id: "toolu_p1",
          exit: 0,
          startMs: ms(75),
          endMs: ms(68),
          pr: "https://github.com/acme/storefront/pull/57",
        },
      ],
    },
    {
      n: 8,
      kind: "claude",
      text: "Opened the PR. The tests pass; lint flags `src/cart.ts:12:5`, which isn't in this checkout. Notes are in `README.md:1`.\n\n✅ Safe to close",
      at: at(65),
      steps: [],
    },
  ];
}

/** The steps thread and a turn under way after it: five runs of steps, the
 *  third with a failed lint, the last a command still running. */
export function workingThread(root: string, nowSec: number): Entry[] {
  const at = (ago: number) => nowSec - ago;
  const ms = (ago: number) => (nowSec - ago) * 1000;
  const run = (n: number, ago: number, steps: Entry["steps"]): Entry => ({ n, kind: "steps", text: "", at: at(ago), steps });
  return [
    ...stepsThread(root, nowSec - 120),
    { n: 9, kind: "you", text: "make the total a const and run every check again", at: at(60), steps: [] },
    {
      n: 10,
      kind: "claude",
      text: "Reading the cart code first.",
      at: at(58),
      steps: [],
      // What it thought, for the Read view's Thinking level (readDetail.ts).
      thought: { text: "The total is reassigned in the loop, so making it a const means summing into a new name. Read the cart and its test before touching it.", secs: 4 },
    },
    run(11, 57, [
      { tool: "Read", target: `${root}/src/cart.ts`, ok: true },
      { tool: "Read", target: `${root}/src/cart.test.ts`, ok: true },
      { tool: "Grep", target: "total", ok: true },
    ]),
    run(12, 50, [{ tool: "Edit", target: `${root}/src/cart.ts`, ok: true, detail: "-  let total = 0;\n+  const total = 0;" }]),
    { n: 13, kind: "claude", text: "Now the checks.", at: at(45), steps: [] },
    run(14, 44, [
      // An id, so its output can be asked for (the preview makes one up).
      { tool: "Bash", target: "npm test", ok: true, exit: 0, startMs: ms(44), endMs: ms(30), id: "toolu_demo_npm_test" },
      {
        tool: "Bash",
        target: "npm run lint",
        ok: false,
        exit: 1,
        startMs: ms(44),
        endMs: ms(38),
        detail: "> storefront@1.0.0 lint\n> eslint src\n\nsrc/cart.ts\n  14:3  error  'total' is constant  no-const-assign\n\n1 problem (1 error, 0 warnings)",
      },
    ]),
    run(15, 28, [
      { tool: "Edit", target: `${root}/src/cart.ts`, ok: true, detail: "-  total += line.price;\n+  const sum = total + line.price;" },
      { tool: "Bash", target: "npm run lint", ok: true, exit: 0, startMs: ms(26), endMs: ms(22) },
    ]),
    {
      ...run(16, 20, [{ tool: "Bash", target: "npm run e2e", ok: null, startMs: ms(20) }]),
      thought: { text: "Lint passes with the sum in its own const. The end-to-end run is the last check left.", secs: 2 },
    },
  ];
}
