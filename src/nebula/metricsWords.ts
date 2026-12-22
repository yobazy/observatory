// What the Metrics view calls the things it counts: an event's name is a
// token ("needs_you.open", metricsSchema.ts), which says little on its own.
import { words } from "./metricsSchema.ts";

const NAMES: Record<string, string> = {
  "needs_you.open": "Opened a thread waiting on you",
  "needs_you.answered": "Answered a thread",
  "task.start": "Started a task",
  "task.opened": "A new task's thread opened",
  "terminal.open": "Opened a thread's terminal",
  "reply.send": "Sent a reply",
  "project.add": "Added a project",
  new_task: "New task",
  add_project: "Add project",
  needs_you: "Needs you",
  pair: "Pair a phone",
  thread_opened: "Its thread opened",
  opened: "Opened",
  started: "Started",
  answered: "Answered",
  // Pages the app calls something else inside.
  inbox: "Decisions",
  dispatch: "Dispatch board",
  sessions: "Threads, none open",
};

/** An event, screen or step in plain words; the token spaced out when it
 *  has none here ("decisions.chip_send" → "Decisions chip send"). */
export function nameOf(token: string): string {
  const own = Object.hasOwn(NAMES, token) ? NAMES[token] : words(token);
  return own.charAt(0).toUpperCase() + own.slice(1);
}
