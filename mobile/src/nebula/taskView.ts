// What the Tasks tab (S96) says of each task and where Start goes: a row's
// one line of where it stands (the live line while it works, the question
// Decisions shows, the usage limit's card, else the last reply's first
// line or what you last asked), its word, each machine's ideas for Up next
// (the desktop's prefs, read per machine), and New task with an idea
// written in. The grouping itself is shared (`@shared/nebula/taskStates`).
// Free of React Native, so its tests run under Node.
import { withoutFences } from "@shared/nebula/replyBlocks";
import { formName } from "./replyBlocks";
import { withoutAddedLine } from "@shared/nebula/addedLines";
import { stageLine, type OfItem } from "@shared/nebula/hostItems";
import { byState, firstLine, type ByState, type IdeaMachine, type NextIdea, type Task, type Why } from "@shared/nebula/taskStates";
import { continueLine, type AutoContinue } from "@shared/nebula/sessionHealth";
import { STANDING_WORD } from "@shared/nebula/standing";
import type { Waiting } from "@shared/nebula/waiting";
import { keepEach } from "@/lib/same";
import type { World } from "./reducer";
import type { Prefs } from "./home";
import type { LiveLine } from "./liveLine";

/** Each machine's ideas and Reach from its desktop's prefs; a machine
 *  whose desktop keeps none has nothing for Up next. */
export const ideaMachinesOf = (machines: readonly { hostId: string; name: string; world: World; prefs: Prefs }[]): IdeaMachine[] =>
  machines.map((m) => ({ hostId: m.hostId, name: m.name, world: m.world, ideas: m.prefs.ideas, projectReach: m.prefs.projectReach }));

/** Whether any machine's desktop keeps ideas at all: Up next shows only then. */
export const hasIdeas = (machines: readonly IdeaMachine[]) => machines.some((m) => !!m.ideas?.length);

/** New task with the idea written in, on its project and machine when it
 *  has one there (else the form's own pick of project). */
export function ideaHref(n: NextIdea) {
  return {
    pathname: "/new",
    params: { task: n.idea.text, host: n.hostId, ...(n.project ? { project: n.project.id } : {}) },
  } as const;
}

/** A task's word, beside its line, where the state alone doesn't say it. */
export const WHY_WORD: Partial<Record<Why, string>> = {
  decide: STANDING_WORD.needs,
  prompt: STANDING_WORD.needs,
  unread: "New",
  limit: STANDING_WORD.limit,
  ended: "Ended",
  "cut off": "Lost connection",
  starting: "Starting",
  "not started": "Not started",
  archived: "Archived",
};

export interface LineParts {
  /** Its terminal's live line, while it works. */
  live?: LiveLine | null;
  /** Its last reply, as Decisions last read it. */
  reply?: string | null;
  /** What Decisions shows it waiting on. */
  waiting?: Waiting | null;
  /** Its auto-continue record (S85). */
  limit?: AutoContinue | null;
  now: number;
}

/** What you last asked it, as a line. */
const lastAsked = (t: Task) => {
  const p = t.agent.recent_prompts[t.agent.recent_prompts.length - 1]?.text;
  const line = p ? firstLine(withoutAddedLine(p)) : null;
  return line ? `You: ${line}` : null;
};

/** The line when there's nothing better to say. */
const FALLBACK: Record<Why, string> = {
  decide: "Waiting on you",
  prompt: "Waiting on a prompt in its terminal",
  unread: "Finished",
  working: "Working",
  starting: "Starting",
  "not started": "Not started",
  limit: "Stopped at a usage limit",
  ended: "Ended",
  "cut off": "Lost its connection",
  done: "Done",
  archived: "Archived",
};

/** One line of where a task is: the live line while it works; the question
 *  it asks; the usage limit's card; else its last reply's first line, else
 *  what you last asked. */
export function taskLine(t: Task & { item?: OfItem }, p: LineParts): string {
  const line = ownLine(t, p);
  const { item } = t;
  if (!item) return line;
  // What waits on you, or stopped, says so, and which thread it's from.
  if (t.why === "decide" || t.why === "prompt" || t.why === "limit" || t.why === "ended") return item.fromReview ? `Its review: ${line}` : line;
  return item.stage ? stageLine(item.stage) : line;
}

function ownLine(t: Task, p: LineParts): string {
  if (t.why === "working" && p.live) {
    // Not how long: the row's age says it.
    const doing = [p.live.busy, p.live.line].filter(Boolean).join(" · ");
    if (doing) return doing;
  }
  if (t.why === "limit") return continueLine(p.limit, p.now) ?? FALLBACK.limit;
  if (t.why === "decide" && p.waiting) {
    const ask = p.waiting.card?.asks.find((a) => !a.superseded) ?? p.waiting.earlier[0]?.asks[0];
    // A yes/no card's question is its Needs you note, not a numbered ask.
    const card = p.waiting.card;
    const form = card && !ask ? formName(card) : null;
    const q = ask ? firstLine(withoutFences(ask.text)) : form ? `Fill in ${form}` : card?.asksNote ? firstLine(withoutFences(card.asksNote)) : null;
    if (q) return q;
    if (p.waiting.prompt) return p.waiting.said ? (firstLine(p.waiting.said) ?? FALLBACK.prompt) : FALLBACK.prompt;
  }
  const said = p.reply ? firstLine(withoutFences(p.reply)) : null;
  const line = said ?? lastAsked(t);
  // A failure leads its line, so a quiet row still says it.
  if (t.why === "cut off") return line ? `Lost connection · ${line}` : FALLBACK[t.why];
  return line ?? FALLBACK[t.why];
}

export interface TaskLists {
  all: Task[];
  by: ByState;
}
export const NO_TASKS: TaskLists = { all: [], by: byState([]) };

/** The tasks as they stand, each that says what it said being the one it
 *  was, in `all` and in its state's list alike: a row is left alone by its
 *  task being the same one, and Home tells its two lists apart by it. */
export function settleTasks(was: TaskLists, tasks: readonly Task[]): TaskLists {
  const all = keepEach(was.all, tasks, (t) => t.key) as Task[];
  if (all === was.all) return was;
  const by = byState(all);
  for (const k of Object.keys(by) as (keyof ByState)[]) by[k] = keepEach(was.by[k], by[k], (t) => t.key) as Task[];
  return { all, by };
}
