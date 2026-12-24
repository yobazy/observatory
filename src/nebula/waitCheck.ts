// Whether a Claude thread nebula reports as waiting on you really is. nebula
// sets needs_feedback from Claude's hooks, and some of them are late or come
// from elsewhere: a permission_prompt notification Claude defers by 6s, or a
// background subagent's, lands while the turn works on (thinking, reading
// files) or while the thread sits at its prompt with subagents out, and
// nothing clears it until the foreground's next tool call. Each one used to
// flag the thread, notify you and tell its lead "needs you". So the app holds
// such a status as working (holds.ts) until this check, run on its screen
// (waitWatch.ts), finds the wait: a menu or question (a permission prompt, an
// AskUserQuestion, a trust or MCP prompt) or a hook's report of an MCP
// question or sign-in. Kept free of the app so its tests run under Node.
import { askedYou } from "./approvals.ts";
import { claudeAsk } from "./claudeAsk.ts";
import { looksLikeMenu } from "./limitGate.ts";
import { findQuestion, looksLikePicker } from "./question.ts";
import { screenBusy } from "./stall.ts";

/** A report a hook or the terminal sent this long before nebula's status
 *  change still speaks for it: the two race (programStatus.ts). */
const SLACK_MS = 5_000;

export type WaitCheck = "waiting" | "working";

/** What the evidence says about a needs_feedback nebula set at `since`:
 *  `screen`, the terminal's rows (null when it has none to read), and the
 *  latest `report` from its hooks or terminal. */
export function checkWait(e: {
  since: number;
  screen: string[] | null;
  report?: { state: string; at: number } | null;
}): WaitCheck {
  // An MCP server's question or a sign-in: a hook said so, whatever the screen shows.
  if (e.report?.state === "blocked" && e.report.at >= e.since - SLACK_MS) return "waiting";
  // Nothing to check against: go by nebula.
  if (!e.screen) return "waiting";
  // The spinner: the turn is under way, and a prompt would have replaced it.
  if (screenBusy(e.screen)) return "working";
  if (findQuestion(e.screen) || looksLikePicker(e.screen)) return "waiting";
  // At its input box with no menu up: whatever it's waiting for, it isn't a prompt.
  return "working";
}

/** What a permission prompt asks, over its Yes and No. */
const PERMISSION = /^(?:do you want|would you like) to\b/i;

/** Whether the screen of a Claude thread nebula has as *working* asks you
 *  something: a question it put to you, or a permission prompt. nebula sets
 *  it back to running at a background subagent's next tool call, with the
 *  question still up. A menu you opened yourself (/model) isn't one. */
export function asksWhileWorking(screen: string[]): boolean {
  if (claudeAsk(screen) !== undefined) return true;
  if (screenBusy(screen)) return false;
  const q = findQuestion(screen);
  return !!q && (askedYou(q) || PERMISSION.test(q.prompt));
}

/** Whether a thread held as asking still is: any question or menu counts,
 *  since one step of it can look unlike the one before. Not the usage limit's,
 *  which comes up in a question's place: that thread is held by limits.ts. */
export const stillAsks = (screen: string[]): boolean => !!findQuestion(screen) || (looksLikePicker(screen) && !looksLikeMenu(screen));
