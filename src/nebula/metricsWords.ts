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
  "board.sort": "Sorted the board",
  "worktree.new": "Made a worktree",
  "terminal.new": "Opened a new terminal",
  "card.send": "Answered from a card",
  "card.quick": "Answered with a quick reply",
  "card.option": "Picked an option on a card",
  "home.quick": "Answered with a quick reply on Chat",
  "comment.pin": "Pinned a comment",
  "comment.send": "Sent comments",
  "decision.put_away": "Put a decision away",
  "decisions.open": "Opened Decisions",
  "decisions.chip_send": "Sent an answer in Decisions",
  "decisions.take_recommended": "Took what a thread recommends",
  "decisions.swipe": "Swiped a decision",
  "row.swipe": "Swiped a thread's row",
  "decisions.filter": "Filtered Decisions",
  "decisions.put_away_older": "Put older decisions away",
  "decisions.undo": "Undid something in Decisions",
  "decisions.first_card": "Decisions' first card",
  "tasks.open": "Opened a task",
  "tasks.filter": "Filtered Tasks",
  "tasks.only": "Narrowed Tasks",
  "tasks.start_idea": "Started an idea",
  "tasks.pipeline_open": "Opened a pipeline",
  "goto.open": "Opened Go to",
  "goto.go": "Went somewhere with Go to",
  "goto.next": "Went to the next one waiting",
  "live_line.seen": "Saw what a thread is doing",
  "live_line.open": "Opened what a thread is doing",
  first_content: "App's first content",
  "update.download": "Downloaded an update",
  "update.apply": "Updated the app",
  "theme.change": "Changed the theme",
  dictation: "Dictated",
  celebration: "Saw a celebration",
  // Errors, by kind: one nothing caught, one from work in the background.
  js: "Error in the app",
  uncaught: "Something broke on screen",
  rejection: "Something failed in the background",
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
 *  has none here ("panel.move" → "Panel move"). */
export function nameOf(token: string): string {
  const own = Object.hasOwn(NAMES, token) ? NAMES[token] : words(token);
  return own.charAt(0).toUpperCase() + own.slice(1);
}
