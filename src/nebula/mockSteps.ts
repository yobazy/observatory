// The browser preview's thread for the Read view's steps (mockReads.ts,
// `localStorage["mock.reader"] = "steps"`): a turn Stop cut short, then one
// with a long command output, a failed lint, an MCP call and a PR it opened.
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
