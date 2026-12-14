// Screens agents wait on, as read off their terminals: the desktop's
// captures (tests/question.test.mjs, drawn by the Claude Code versions named
// there), and the sandbox's fake agent's (scripts/fake-agent.sh), for the
// reader's question panel (S78).

const rule = "─".repeat(90);

/** Claude Code 2.x: an edit's permission prompt in its box. */
export const claudeEdit = [
  "⏺ Update(src/cart/sync.ts)",
  "╭──────────────────────────────────────────────╮",
  "│ Do you want to make this edit to sync.ts?    │",
  "│ ❯ 1. Yes                                     │",
  "│   2. Yes, and don't ask again this session   │",
  "│   3. No, and tell Claude what to do          │",
  "│      differently (esc)                       │",
  "╰──────────────────────────────────────────────╯",
];

/** Claude Code 2.x: a Bash command's permission prompt. */
export const bashPrompt = [
  "⏺ Checking whether each branch adds anything:",
  "",
  "────────────────────────────────────────────────",
  " Bash command",
  "",
  "   git merge-tree --write-tree origin/main thread-tags",
  "",
  "   Check what the branch would add",
  "",
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. No, and tell Claude what to do differently (esc)",
  "",
  " Esc to cancel · Tab to amend",
];

/** Claude Code's plan approval, as it ends plan mode: a numbered menu. */
export const planApproval = [
  "⏺ User approved Claude's plan? Here is the plan:",
  rule,
  " Ready to code?",
  "",
  " Here is Claude's plan:",
  " Round the cart total to cents and add a test.",
  "",
  " Would you like to proceed?",
  "",
  " ❯ 1. Yes, and auto-accept edits",
  "   2. Yes, and manually approve edits",
  "   3. No, keep planning",
  "",
];

/** Codex's approval of a command: a numbered menu under `›`. */
export const codexApproval = [
  "• Running git push origin fix-rounding",
  "",
  "  Would you like to run the following command?",
  "",
  "  $ git push origin fix-rounding",
  "",
  "› 1. Yes, proceed",
  "  2. Yes, and don't ask again for this command",
  "  3. No, and tell Codex what to do differently",
  "",
  "  Press enter to confirm or esc to cancel",
];

/** Claude Code 2.1.340: an MCP server's question, Accept and Decline on a row. */
export const mcpRow = [
  "● Calling claude.ai Supabase… (ctrl+o to expand)",
  '  ⎿  "create or replace function public.report_user("',
  "",
  rule,
  "  MCP server “claude.ai Supabase” requests your input",
  "",
  "  Run this query on project link-prod?",
  "",
  "    Accept  ❯ Decline",
  "",
  "  ↑/↓ to navigate · Esc to cancel",
];

/** Claude Code 2.1.318: AskUserQuestion, a note under each choice and a line to type your own. */
export const askUser = [
  "⏺ Calling Flowsavvy 4 times…",
  rule,
  "←  ☐ Sangeet bus  ☐ Wedding bus  ☐ Old block  ✔ Submit  →",
  "",
  "│ Both shuttles leave from the Sheraton Parkway hotel. Do you want the Sangeet shuttle?",
  "",
  "❯ 1. No, thank you",
  "     You get to the Sangeet yourself.",
  "  2. Yes, please",
  "     Take the 5:30 PM shuttle from the Sheraton Parkway.",
  "  3. Type something.",
  rule,
  "  4. Chat about this",
  "",
  "Enter to select · Tab/Arrow keys to navigate · Esc to cancel",
];

/** Claude Code's folder trust prompt, before its first turn. */
export const trust = [
  "────────────────────────────────────────────────────────────────────────────────",
  " Accessing workspace:",
  "",
  " /Users/me/Programming/pixel-pets",
  "",
  " Quick safety check: Is this a project you created or one you trust? (Like your",
  " own code, a well-known open source project, or work from your team). If not,",
  " take a moment to review what's in this folder first.",
  "",
  " Security guide",
  "",
  " ❯ No, exit",
  "   Yes, I trust this folder",
  "",
  " Enter to confirm · Esc to cancel",
];

/** A y/n prompt, as a script or an installer asks. */
export const yesNo = ["Removing 3 worktrees: fix-a, fix-b, fix-c", "Continue? [y/N] "];

/** The fake agent's `ask`: a question a typed line answers. */
export const freeText = ["fake agent in /r/shop", "› ask to edit", "Allow me to edit README.md? (reply y)"];

/** A menu with no numbers or footer to read it by: arrow keys answer it. */
export const oddMenu = ["Pick a branch to rebase onto:", "  1) main", "  2) release", "> "];

/** A newer Claude Code's AskUserQuestion, as the iPhone showed it: boxes with
 *  no numbers, Next under them, moved through with ↑/↓ and ticked with space. */
export const tickList = [
  "⏺ I found the Craft Anything CLI inside its app bundle.",
  rule,
  "←  ☐ Phone tabs  ✔ Submit  →",
  "",
  "Which tabs should the phone keep in its bar? The rest move under More.",
  "",
  "❯ ☐ Chat",
  "  ☒ Tasks",
  "  ☐ Other",
  "",
  "  Next",
  "↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel",
];
