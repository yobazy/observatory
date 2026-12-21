// Threads that work together (src-tauri/src/team/): who a thread's teammates
// are and how each one stands, for the roster above its reply box
// (reader/TeamRoster.tsx). The mail and who started whom come from
// team_read; the threads' names and statuses from the store. Pure, so the
// tests read it without the app.

export type TeamKind = "task" | "message" | "question" | "reply" | "done" | "notice";

/** One message, as view.rs sends it. A notice is `from` the thread it's about. */
export interface TeamMessage {
  id: number;
  from: string;
  to: string;
  kind: TeamKind;
  body: string;
  replyTo: number | null;
  /** Unix ms, as every time here. */
  at: number;
  readAt: number | null;
}

/** A thread another one started. */
export interface TeamLink {
  worker: string;
  starter: string;
  depth: number;
  at: number;
  doneAt: number | null;
  /** Its starter was told it stopped without saying it was done. */
  stoppedAt: number | null;
}

export interface Team {
  /** Everyone in it but the thread asked about. */
  members: string[];
  links: TeamLink[];
  messages: TeamMessage[];
}

export const NO_TEAM: Team = { members: [], links: [], messages: [] };

/** What the roster needs of a thread. */
export interface TeamAgent {
  id: string;
  name: string;
  kind: string;
  status: string;
  archived?: boolean;
}

export type MateState = "needs-you" | "stopped" | "asked" | "working" | "idle" | "done" | "gone";

/** Most pressing first: the order the rows come in. */
const ORDER: MateState[] = ["needs-you", "stopped", "asked", "working", "idle", "done", "gone"];

const WORD: Record<MateState, string> = {
  "needs-you": "Needs you",
  stopped: "Stopped before it was done",
  asked: "Waiting on an answer",
  working: "Working",
  idle: "Idle",
  done: "Done",
  gone: "Gone",
};

export interface Mate {
  id: string;
  name: string;
  /** "Codex", "Claude": blank for a thread that's gone. */
  agent: string;
  /** How it's tied to the thread shown: one it started, the one that
   *  started it, one a teammate started, or one it only traded mail with. */
  tie: "started" | "starter" | "under" | "peer";
  state: MateState;
  word: string;
  /** The last thing said between it and the team, on one line. */
  last: string | null;
  lastAt: number | null;
  /** Its turn is under way, so Stop has something to stop. */
  canStop: boolean;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** What `m` reads as beside `mate`'s name. */
function said(m: TeamMessage, mate: string): string {
  const body = oneLine(m.body);
  // A notice goes on to tell the agent what to run: its first sentence is yours.
  if (m.kind === "notice") return `Observatory: ${body.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? body}`;
  if (m.from === mate) {
    const verb = { question: "Asked", reply: "Answered", done: "Done", message: "Said", task: "Started one on" }[m.kind];
    return `${verb}: ${body}`;
  }
  const verb = { question: "Was asked", reply: "Was told", done: "Was told", message: "Was told", task: "Task" }[m.kind];
  return `${verb}: ${body}`;
}

function stateOf(id: string, team: Team, agent: TeamAgent | undefined): MateState {
  if (!agent || agent.archived) return "gone";
  const link = team.links.find((l) => l.worker === id);
  if (link?.doneAt != null) return "done";
  if (link?.stoppedAt != null) return "stopped";
  // Its CLI is asking the user something: a permission, a plan.
  if (agent.status === "needs_feedback") return "needs-you";
  if (agent.status === "running") return "working";
  const waiting = team.messages.some((q) => q.kind === "question" && q.from === id && !team.messages.some((r) => r.replyTo === q.id && r.from === q.to));
  return waiting ? "asked" : "idle";
}

/** `me`'s teammates, most pressing first, then by who spoke last. `label`
 *  names an agent kind ("codex" → "Codex"). */
export function roster(team: Team, me: string, agents: Record<string, TeamAgent | undefined>, label: (kind: string) => string): Mate[] {
  const mates = team.members
    .filter((id) => id !== me)
    .map((id): Mate => {
      const agent = agents[id];
      const mail = team.messages.filter((m) => m.from === id || m.to === id);
      const newest = mail.length ? mail[mail.length - 1] : null;
      const state = stateOf(id, team, agent);
      const tie = team.links.some((l) => l.worker === id && l.starter === me)
        ? "started"
        : team.links.some((l) => l.worker === me && l.starter === id)
          ? "starter"
          : team.links.some((l) => l.worker === id)
            ? "under"
            : "peer";
      return {
        id,
        name: agent?.name ?? "A thread that's gone",
        agent: agent ? label(agent.kind) : "",
        tie,
        state,
        word: WORD[state],
        last: newest ? said(newest, id) : null,
        lastAt: newest?.at ?? null,
        canStop: state === "working" || state === "needs-you",
      };
    });
  return mates.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name));
}

/** Whether a teammate is held up until you do something. */
export const needsLook = (mates: Mate[]) => mates.some((m) => m.state === "needs-you" || m.state === "stopped");

const COUNTED: [MateState, string][] = [
  ["needs-you", "needs you"],
  ["stopped", "stopped"],
  ["asked", "waiting"],
  ["working", "working"],
  ["idle", "idle"],
  ["done", "done"],
  ["gone", "gone"],
];

/** The roster folded to a line: "Working with Fix login (Codex) · Working",
 *  or "Working with 3 agents · 1 stopped · 1 working · 1 done". */
export function rosterLine(mates: Mate[]): string {
  if (!mates.length) return "";
  if (mates.length === 1) {
    const m = mates[0];
    return `Working with ${m.name}${m.agent ? ` (${m.agent})` : ""} · ${m.word}`;
  }
  const counts = COUNTED.flatMap(([state, word]) => {
    const n = mates.filter((m) => m.state === state).length;
    return n ? [`${n} ${word}`] : [];
  });
  return `Working with ${mates.length} agents · ${counts.join(" · ")}`;
}

/** The line Observatory types into a thread with mail (team/brief.rs
 *  `pointer`), as what to show for it: it reads as a message of yours in the
 *  thread's log, and isn't one. Null for anything you typed. */
export function mailLine(prompt: string): string | null {
  const m = prompt.trim().match(/^You have (a message|\d+ messages) from the agents you work with\. Read with: \S+ team check$/);
  return m ? `Observatory told it there ${m[1] === "a message" ? "is a message" : `are ${m[1]}`} from the agents it works with` : null;
}

/** The same team, when a read brought nothing new: what's shown stays as it is. */
export function sameTeam(a: Team, b: Team): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
