// Chat with a project (S29): each project's lead is a chat with its pet,
// not a thread. This file is the pure part: the lead's transcript as chat
// items (your messages, the app's [observatory] lines as small event lines
// in plain words, the lead's replies without their action lines, and under
// each reply the tasks it started and the asks it made), a task's place on
// the card's four steps, the chat row's one-line preview, and today's cost.
// ProjectChat.tsx draws it. Kept free of the app so its tests run under
// plain Node; value imports name their .ts files for that.
import { promptLeads, rosterChange, rosterNames, threadQuestion } from "./chatAside.ts";
import { LINE_PREFIX, RULES_END, VOICE_END } from "./lead.ts";
import { actionName, askKey, withoutActions, type AskAction, type Outcome, type StartedState } from "./leadActions.ts";
import { plainLine } from "./leadChat.ts";
import { answerText, deskLines, withoutList } from "./leadDesk.ts";
import { DESK_ON, DESK_RULES_END, isTopAsks } from "./leadDeskRules.ts";
import { splitHeld } from "./leadWake.ts";
import { checkedCommand, verdictWords } from "./leadChecks.ts";
import { readCard } from "./replycard.ts";
import type { Entry, TStep } from "./transcript";

/** A task a lead started, as the chat shows it under its reply. */
export interface ChatTask {
  taskId: string;
  branch: string;
  /** When it was started (ms). */
  at: number;
  /** The reply whose START it was, when known: its entry and its time. */
  n?: number;
  replyAt?: number;
  label: StartedState;
  /** Its PR's checks, while it has one open. */
  checks?: { state: string; failing: string[] } | null;
  /** Its thread, while there is one to open. */
  agentId?: string;
}

export type ChatItem =
  | { kind: "me"; key: string; text: string; at: number }
  /** `thread`: the agent it's about, for a click to open it. `answer`: what
   *  the lead told the thread that asked. */
  | { kind: "event"; key: string; text: string; at: number; thread?: string; answer?: { n: number; text: string } }
  | { kind: "pet"; key: string; n: number; text: string; at: number }
  | { kind: "task"; key: string; task: ChatTask }
  /** `done` says why an ask can't be answered any more, or null while it
   *  can: answered, asked again later, or overtaken (the PR merged). */
  | { kind: "ask"; key: string; n: number; at: number; ask: AskAction; done: string | null };

/** The reply whose decisions take taps: the latest one since you last said
 *  something that `asks` says has decisions, or else the latest reply. An
 *  update landing after it (a task finished, a reply with nothing to
 *  decide) leaves its decisions live. -1 when you spoke last. */
export function liveReply(items: readonly ChatItem[], asks: (text: string) => boolean): number {
  let latest = -1;
  let asking = -1;
  for (const it of items) {
    if (it.kind === "me") latest = asking = -1;
    else if (it.kind === "pet") {
      latest = it.n;
      if (asks(it.text)) asking = it.n;
    }
  }
  return asking >= 0 ? asking : latest;
}

export interface ChatInput {
  leadId: string;
  /** The lead's started tasks (S28's records, with where each is now). */
  tasks?: readonly ChatTask[];
  /** What each reply made happen (S28): its asks. */
  outcomes?: readonly Outcome[];
  /** Whether an ask was answered, by askKey(). */
  answered?: (key: string) => boolean;
  /** A thread's title, for "Nudged Fix login". */
  name?: (agentId: string) => string | undefined;
  /** Why an ask is overtaken by what's happened since ("#12 is merged",
   *  "That thread is archived"), or null while it still stands. */
  settled?: (ask: AskAction) => string | null;
  /** Its first message is yours, not a starting prompt: the assistant
   *  (S97) starts with none. */
  noOpening?: boolean;
}

type ChatEntry = Pick<Entry, "n" | "kind" | "text" | "at"> & { steps?: readonly TStep[] };

/** The command the assistant has your words passed on with (assistant/pass_on/). */
export const PASS_ON = "~/.config/observatory/bin/observatory assistant pass-on";

const UNSURE = "Couldn't tell whether your message was passed on. Look in the thread it was for";

/** What it printed: "Sent to storefront's lead: …", or why nothing went. From
 *  the command itself, so whatever the assistant says of it, this is what
 *  happened. Run in any other shape (piped, in the background, with an echo
 *  after it) what's printed proves nothing, and this says so. Null for any
 *  other step, and while it runs. */
function passedOn(s: TStep): string | null {
  if (s.tool !== "Bash" || s.ok === null || !s.target.includes("observatory assistant pass-on")) return null;
  const said = s.detail?.trim() ?? "";
  return s.target.trim() === PASS_ON && /^(Sent to |Not sent: )/.test(said) ? said : UNSURE;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const upper = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// `<thread title> on <branch> (agent <id>)`, then a PR link, then `: <need>`.
const ABOUT = /^(.*) on (\S+) \(agent ([\w-]+)\)(?: (https?:\/\/\S+))?(?:: ([\s\S]*))?$/;

/** An [observatory] line in plain words: "CI failed on #193: lint",
 *  "Started fix-bottom-clip", "You merged #12". */
export function eventText(line: string, name: (agentId: string) => string | undefined = () => undefined): string {
  const body = oneLine(line.startsWith(LINE_PREFIX) ? line.slice(LINE_PREFIX.length) : line);
  const thread = (id: string) => name(id) ?? id;
  let m: RegExpMatchArray | null;
  // A thread's event (S17, S28): `<kind>[ #n]: <title> on <branch> (agent id)…`.
  if ((m = body.match(/^(finished|failed|stalled|needs you|PR opened|CI failed|CI passed|PR merged|safe to close)(?: #(\d+))?: ([\s\S]*)$/))) {
    const [, kind, pr, rest] = m;
    const about = rest.match(ABOUT);
    const title = oneLine(about?.[1] ?? rest);
    const need = oneLine(about?.[5] ?? "").replace(/…$/, "");
    switch (kind) {
      case "finished":
        return `${title} finished`;
      case "failed":
        return need ? `${title} failed: ${need}` : `${title} failed`;
      case "stalled":
        return need ? `${title} stalled: ${need}` : `${title} stalled`;
      case "needs you":
        return `${title} needs you`;
      case "PR opened":
        return pr ? `${title} opened #${pr}` : `${title} opened a PR`;
      case "CI failed":
        return `CI failed on #${pr}${need ? `: ${need}` : ""}`;
      case "CI passed":
        return `CI passed on #${pr}`;
      case "PR merged":
        return `#${pr} merged`;
      default:
        return `${title} is safe to close`;
    }
  }
  // A started task's report, question or stop (workerReport.ts).
  if ((m = body.match(/^DONE (done|blocked|failed): ([\s\S]*)$/))) {
    const about = m[2].match(ABOUT);
    const title = oneLine(about?.[1] ?? m[2]);
    const what = oneLine(about?.[5] ?? "").split(" | ")[0];
    const word = m[1] === "done" ? "is done" : m[1] === "blocked" ? "is blocked" : "failed";
    return `${title} ${word}${what ? `: ${what}` : ""}`;
  }
  if ((m = body.match(/^ASK from (.+) \(agent [\w-]+\): ([\s\S]*?)(?: Answer with REPLY .*)?$/))) return `${oneLine(m[1])} asks: ${oneLine(m[2])}`;
  if ((m = body.match(/^(exited|lost): ([\s\S]*)$/))) {
    const title = oneLine(m[2].match(ABOUT)?.[1] ?? m[2]);
    return m[1] === "exited" ? `${title} stopped without a report` : `${title} is gone without a report`;
  }
  if ((m = body.match(/^sent your answer to ([\w-]+)$/))) return `Answered ${thread(m[1])}`;
  // What the app did with the lead's action lines (S28).
  if ((m = body.match(/^started (\S+) \(agent [\w-]+\)$/))) return `Started ${m[1]}`;
  // "queued fix-a: 2 running, …" is how it was said before S155.
  if ((m = body.match(/^queued ([^\s,:]+)(,|:) (.*)$/))) return `Queued ${m[1]}${m[2]} ${m[3]}`;
  if ((m = body.match(/^nudged ([\w-]+)$/))) return `Nudged ${thread(m[1])}`;
  if ((m = body.match(/^held your (nudge|answer) to ([\w-]+), not sent: (.*?)(?:\. Don't send it again: .*)?$/))) return `Held the ${m[1]} to ${thread(m[2])}: ${m[3]}`;
  if ((m = body.match(/^cut off: ([\s\S]*)$/))) return `${oneLine(m[1].match(ABOUT)?.[1] ?? m[1])} closed while its subagents were still out`;
  if ((m = body.match(/^not taken: your message to (.*?) \(agent [\w-]+\): (.*?)(?:, so don't send it again)?$/))) return `${m[1]} didn't take the lead's message: ${m[2]}`;
  if ((m = body.match(/^refused (START|NUDGE|REPLY|PASS|ASK merge|ASK archive|ARCHIVE|REMOVE|MERGE|RELEASE) (.+?): (.*)$/))) {
    const [, what, target, why] = m;
    const verb = {
      START: "start",
      NUDGE: "nudge",
      REPLY: "answer",
      PASS: "pass work to",
      "ASK merge": "ask to merge",
      "ASK archive": "ask to archive",
      ARCHIVE: "archive",
      REMOVE: "remove",
      MERGE: "merge",
      RELEASE: "start the release",
    }[what];
    const on = what === "NUDGE" || what === "REPLY" || what === "ASK archive" || what === "ARCHIVE" ? thread(target) : target;
    return `Didn't ${verb} ${on}: ${why}`;
  }
  if ((m = body.match(/^refused REPORT: (.*)$/))) return `Didn't report the bug: ${m[1]}`;
  if ((m = body.match(/^reported the bug to (Lead .+)$/))) return `Reported the bug to ${m[1]}`;
  if ((m = body.match(/^bug report from (Lead .+?) \(agent [\w-]+\): ([\s\S]*)$/))) return `${m[1]} reports: ${m[2]}`;
  if ((m = body.match(/^passed to (Lead .+)$/))) return `Passed to ${m[1]}`;
  if ((m = body.match(/^archived ([\w-]+)$/))) return `Archived ${thread(m[1])}`;
  if ((m = body.match(/^removed the worktree on (\S+)$/))) return `Removed ${m[1]}`;
  if ((m = body.match(/^merged (#\d+)(, which was labelled hold)?$/))) return `Merged ${m[1]}${m[2] ?? ""}`;
  if ((m = body.match(/^your level is now (\d), ([^.]+)/))) return `Level ${m[1]}: ${m[2]}`;
  if ((m = body.match(/^the user (merged|archived) (\S+) \(your ASK\)$/))) return `You ${m[1]} ${m[1] === "archived" ? thread(m[2]) : m[2]}`;
  if ((m = body.match(/^the user said no to (merging|archiving) (\S+)$/))) return `You said no to ${m[1]} ${m[1] === "archiving" ? thread(m[2]) : m[2]}`;
  if ((m = body.match(/^couldn't (merge|archive) (\S+): (.*)$/))) return `Couldn't ${m[1]} ${m[1] === "archive" ? thread(m[2]) : m[2]}: ${m[3]}`;
  if ((m = body.match(/^your personality changed to: (.*?)\. Talk this way/))) return `Personality: ${m[1]}`;
  if (body.startsWith("your personality was cleared")) return "Personality cleared";
  if (body.startsWith("your instructions changed")) return "Instructions changed";
  if (body.startsWith("your instructions were cleared")) return "Instructions cleared";
  const answer = answerText(body);
  if (answer) return answer;
  if (body.startsWith("your desk is on")) return "Told how your desk works";
  if (body.startsWith("how your lines arrive changed")) return "Told how its lines arrive now";
  if (/^actions are on\b/.test(body)) return "Starting and nudging threads is on";
  if (body === "actions are off") return "Starting and nudging threads is off";
  if ((m = body.match(/^the user asked their assistant to pass this on, in their own words: (.*)$/))) return `You, through the assistant: ${m[1]}`;
  if ((m = body.match(/^from the top lead: (.*)$/))) return `From the top lead: ${m[1]}`;
  // The top lead's roster (S26): the leads by name, without their paths.
  if ((m = body.match(/^leads: (.*)$/))) {
    const names = m[1] === "none running" ? [] : [...m[1].matchAll(/(Lead[^(,]*?)\s*\(/g)].map((x) => x[1].trim());
    return names.length ? `Leads running: ${names.join(", ")}` : m[1] === "none running" ? "No project leads running" : `Leads: ${m[1]}`;
  }
  return upper(body);
}

/** The thread an [observatory] line is about, by agent id, so the chat can
 *  open it: "Nudged Fix login", "CI failed on #193" (the thread with the
 *  PR), "Started fix-bottom-clip". Null for anything not about one thread. */
export function eventThread(line: string): string | null {
  const body = oneLine(line.startsWith(LINE_PREFIX) ? line.slice(LINE_PREFIX.length) : line);
  let m: RegExpMatchArray | null;
  if ((m = body.match(/^(?:finished|failed|stalled|cut off|needs you|PR opened|CI failed|CI passed|PR merged|safe to close)(?: #\d+)?: ([\s\S]*)$/)))
    return m[1].match(ABOUT)?.[3] ?? null;
  if ((m = body.match(/^started \S+ \(agent ([\w-]+)\)$/))) return m[1];
  if ((m = body.match(/^(?:nudged|archived) ([\w-]+)$/))) return m[1];
  if ((m = body.match(/^held your (?:nudge|answer) to ([\w-]+), /))) return m[1];
  if ((m = body.match(/^not taken: your message to .*? \(agent ([\w-]+)\): /))) return m[1];
  if ((m = body.match(/^refused (?:NUDGE|ASK archive|ARCHIVE) ([\w-]+): /))) return m[1];
  if ((m = body.match(/^bug report from Lead .+? \(agent ([\w-]+)\): /))) return m[1];
  if ((m = body.match(/^the user archived (\S+) \(your ASK\)$/))) return m[1];
  if ((m = body.match(/^(?:the user said no to archiving|couldn't archive) ([\w-]+)\b/))) return m[1];
  return null;
}

/** Where a started task is on the card's four steps (Queued, Running, PR,
 *  Merged), and what its state line says. */
export function taskStep(t: Pick<ChatTask, "label" | "checks">): { step: 0 | 1 | 2 | 3; text: string; tone: "running" | "done" | "bad" | "quiet" } {
  const l = t.label;
  if (l === "queued") return { step: 0, text: "Queued", tone: "running" };
  if (l === "failed") return { step: 0, text: "Didn't start", tone: "bad" };
  if (l === "running") return { step: 1, text: "Running", tone: "running" };
  if (l === "finished") return { step: 1, text: "Finished, no PR yet", tone: "running" };
  if (l === "closed") return { step: 1, text: "Closed", tone: "quiet" };
  if (l === "merged") return { step: 3, text: "Merged", tone: "done" };
  const c = t.checks;
  if (c?.state === "failing") return { step: 2, text: `${l} · checks failing${c.failing.length ? `: ${c.failing.join(", ")}` : ""}`, tone: "bad" };
  if (c?.state === "passing") return { step: 2, text: `${l} · checks passed`, tone: "running" };
  if (c?.state === "pending") return { step: 2, text: `${l} · checks running`, tone: "running" };
  return { step: 2, text: `${l} open`, tone: "running" };
}

/** The lead's transcript as the chat shows it. The starting prompt (the
 *  thread's first entry) is hidden; a message from the app (its lines all
 *  start `[observatory] `) is one event line per line, not your bubble; a
 *  reply loses its action lines (START, NUDGE, ASK, PASS), and one left
 *  empty shows no bubble; under the reply whose START it was, each task it
 *  started, and its asks with whether they're answered. A task from before
 *  S29 (no reply number) goes under the last reply before it started.
 *  "Started"/"Queued" lines for a task with a card are left out: the card
 *  says so. */
/** What a lead replies to events that need nothing from you. */
const NOTED = /^noted[.!]?$/i;
/** A short reply to a message with nothing new in it, asking nothing. */
const saysNothing = (text: string) => text.length < 600 && !splitAsks(text).asks.length && !readCard(text).asks.length;
/** S28's rules, before levels, ended with this. */
const OLD_RULES_END = "Treat it as work I asked for: START it as usual.";
/** Whether a line ends a rules message, from before levels or after. */
const ended = (line: string) => line.trim().endsWith(RULES_END) || line.trim().endsWith(OLD_RULES_END);

export function chatItems(entries: readonly ChatEntry[], input: ChatInput): ChatItem[] {
  const { leadId, tasks = [], outcomes = [], answered = () => false, name, settled = () => null, noOpening = false } = input;
  const sorted = [...entries].sort((a, b) => a.n - b.n);
  const carded = new Set(tasks.map((t) => t.branch));
  // Which reply each task goes under: its own, else the last before it.
  const replies = sorted.filter((e) => e.kind === "claude");
  const under = new Map<number, ChatTask[]>();
  const loose: ChatTask[] = [];
  for (const t of [...tasks].sort((a, b) => a.at - b.at)) {
    // Its reply by entry and time; a record from before S29 (no time), or
    // one whose reply is gone, goes by when it started.
    const own = t.n !== undefined && t.replyAt !== undefined && replies.some((r) => r.n === t.n && r.at === t.replyAt);
    const n = own ? t.n : [...replies].reverse().find((r) => r.at * 1000 <= t.at)?.n;
    if (n === undefined) loose.push(t);
    else under.set(n, [...(under.get(n) ?? []), t]);
  }
  // A reply's asks, by its entry and time: an outcome from a session since
  // restarted can't land on a new reply with the same number. One from
  // before S29 has no time and isn't placed.
  const replyKey = (n: number, at: number) => `${n}@${at}`;
  const asksOf = new Map(outcomes.flatMap((o) => (o.at === undefined ? [] : [[replyKey(o.n, o.at), o.asks] as const])));
  // An ask is one question however often it's asked: answered once, every
  // row asking it is; asked again, only the latest row stands.
  const answeredNames = new Set<string>();
  const lastAsked = new Map<string, number>();
  for (const o of outcomes)
    for (const a of o.asks) {
      if (answered(askKey(leadId, o.n, a, o.at))) answeredNames.add(actionName(a));
      if (o.at !== undefined) lastAsked.set(actionName(a), Math.max(lastAsked.get(actionName(a)) ?? -1, o.at));
    }
  const doneWhy = (at: number, a: AskAction): string | null => {
    if (answeredNames.has(actionName(a))) return "Answered";
    const over = settled(a);
    if (over) return over;
    return (lastAsked.get(actionName(a)) ?? at) > at ? "Asked again below" : null;
  };

  const out: ChatItem[] = [];
  // The leads the top lead was last told of, by its prompt or since.
  let leads: string[] | null = null;
  // Its last message held nothing new, so what it says back doesn't either.
  let nothingNew = false;
  // Another thread's question, whose answer goes in its line.
  let asked: Extract<ChatItem, { kind: "event" }> | null = null;
  for (const e of sorted) {
    if (e.kind === "you") {
      // Words of yours it hasn't answered yet: what it says next may be to you.
      const owed = out.filter((it) => it.kind === "me" || it.kind === "pet").pop()?.kind === "me";
      nothingNew = false;
      asked = null;
      // The lead's starting prompt.
      if (e.n === 0 && !noOpening) {
        leads = promptLeads(e.text);
        continue;
      }
      // Observatory asking about a thread's command (S156): not your words.
      const command = checkedCommand(e.text);
      if (command !== null) {
        out.push({ kind: "event", key: `c${e.n}`, text: command ? `A thread wants to run ${command}` : "A thread wants to run a command", at: e.at });
        continue;
      }
      const question = threadQuestion(e.text);
      if (question) {
        const line = { kind: "event" as const, key: `q${e.n}`, text: `${question.from} asked: ${question.question}`, at: e.at };
        out.push(line);
        if (!owed) asked = line;
        continue;
      }
      const before = out.length;
      // Your words, then any held lines that went along with them (S150).
      const { words, lines } = splitHeld(e.text.trim());
      if (lines.length) {
        // The rules sent when actions are turned on are hidden, like the
        // starting prompt: their example lines aren't events.
        let rules = false;
        let voice = false;
        lines.forEach((line, i) => {
          if (rules) {
            if (ended(line) || line.trim() === DESK_RULES_END) rules = false;
            return;
          }
          // Your new instructions, sent after their event line, are yours
          // to read in Settings, not events, whatever their lines say.
          if (voice) {
            if (line.trim() === VOICE_END) voice = false;
            return;
          }
          if (line.startsWith(`${LINE_PREFIX}your instructions changed.`)) {
            out.push({ kind: "event", key: `e${e.n}.${i}`, text: eventText(line), at: e.at });
            voice = true;
            return;
          }
          if (line.startsWith(`${LINE_PREFIX}actions are on.`) || line.startsWith(`${LINE_PREFIX}your level is now `)) {
            // The change is news; the rules after it aren't. Before levels,
            // S28's rules ended with OLD_RULES_END.
            const head = line.startsWith(`${LINE_PREFIX}actions are on.`) ? `${LINE_PREFIX}actions are on` : line.slice(0, line.indexOf(".") + 1 || undefined);
            out.push({ kind: "event", key: `e${e.n}.${i}`, text: eventText(head), at: e.at });
            rules = !ended(line);
            return;
          }
          if (line.startsWith(DESK_ON)) {
            out.push({ kind: "event", key: `e${e.n}.${i}`, text: eventText(DESK_ON), at: e.at });
            rules = true;
            return;
          }
          if (!line.startsWith(LINE_PREFIX) || isTopAsks(line)) return;
          const now = rosterNames(line);
          if (now) {
            const change = leads && rosterChange(leads, now);
            leads = now;
            if (change) out.push({ kind: "event", key: `e${e.n}.${i}`, text: change, at: e.at });
            return;
          }
          const said = eventText(line, name);
          const started = /^(?:Started|Queued) (\S+?):?(?: |$)/.exec(said);
          if (started && carded.has(started[1])) return;
          const thread = eventThread(line);
          out.push({ kind: "event", key: `e${e.n}.${i}`, text: said, at: e.at, ...(thread ? { thread } : {}) });
        });
      }
      nothingNew = !words && !owed && out.length === before && lines.every((l) => !l.trim() || rosterNames(l));
      if (words) out.push({ kind: "me", key: `m${e.n}`, text: words, at: e.at });
    } else if (e.kind === "claude") {
      const text = verdictWords(e.text) ?? withoutActions(e.text);
      if (asked) {
        const before = asked.answer?.text;
        if (text) asked.answer = { n: e.n, text: before ? `${before}\n\n${text}` : text };
      } else if (text && !NOTED.test(text) && !(nothingNew && saysNothing(text))) out.push({ kind: "pet", key: `p${e.n}`, n: e.n, text, at: e.at });
      for (const t of under.get(e.n) ?? []) out.push({ kind: "task", key: `t${t.taskId}`, task: t });
      for (const a of asksOf.get(replyKey(e.n, e.at)) ?? []) {
        const key = askKey(leadId, e.n, a, e.at);
        out.push({ kind: "ask", key: `a${key}`, n: e.n, at: e.at, ask: a, done: doneWhy(e.at, a) });
      }
    } else if (e.kind === "steps") {
      e.steps?.forEach((s, i) => {
        const text = passedOn(s);
        if (text) out.push({ kind: "event", key: `w${e.n}.${i}`, text, at: e.at });
      });
    } else if (e.kind === "stopped") out.push({ kind: "event", key: `s${e.n}`, text: "Stopped", at: e.at });
  }
  // A task with no reply before it (the lead's session was restarted
  // since) goes where its time puts it.
  for (const t of loose) {
    const at = out.findIndex((it) => "at" in it && it.at * 1000 > t.at);
    out.splice(at < 0 ? out.length : at, 0, { kind: "task", key: `t${t.taskId}`, task: t });
  }
  return out;
}

/** Marks a list's item while its lines are read. */
const ITEM = "\u0001";

/** The chat row's one line: the lead's latest reply, its action lines and
 *  Markdown marks taken off, at most `max` characters. */
export function chatPreview(reply: string | null | undefined, max = 120): string {
  if (!reply) return "";
  const lines = splitAsks(withoutActions(reply)).body
    .split("\n")
    .map((l) => (/^\s*(?:[-*•]|\d+[.)])\s/.test(l) ? `${ITEM}${plainLine(l).replace(/^(?:[-*•]|\d+[.)])\s+/, "")}` : plainLine(l)))
    .filter((l) => l && !/^(```|~~~)/.test(l) && !NOTED.test(l));
  // "Three threads need you:" says nothing without the line under it.
  const more = lines[0]?.endsWith(":") && lines[1]?.startsWith(ITEM) ? lines.slice(1).findIndex((l) => !l.startsWith(ITEM)) : 0;
  const listed = more < 0 ? lines.length - 1 : more;
  const said = lines[0]?.endsWith(":") && lines[1] ? `${lines[0]} ${lines[1]}${listed > 1 ? `, and ${listed - 1} more` : ""}` : lines[0];
  const first = said?.replaceAll(ITEM, "");
  if (!first) return "";
  return first.length <= max ? first : `${first.slice(0, max - 1).trimEnd()}…`;
}

/** What a chat asks you, for its row: the newest question left open. */
export function asksLine(reply: { questions?: { text: string; open: number[] }[] } | null | undefined): string {
  const q = reply?.questions?.at(-1);
  const ask = q && readCard(q.text).asks.find((a) => a.n === q.open[0]);
  return ask ? plainLine(ask.text) : "";
}

/** A usage report cut to today (local time), for "$0.42 today". Typed by
 *  its buckets alone, so the phone can import this file without the
 *  desktop's store (usageData.ts's UsageReport is one of these). */
export function sinceToday<R extends { buckets: { hour: number }[] }>(report: R | null, now = new Date()): R | null {
  if (!report) return null;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
  return { ...report, buckets: report.buckets.filter((b) => b.hour >= start) };
}

/** What the lead is doing, for the foot of its chat: waiting on a prompt
 *  in its terminal (a permission, a choice), which only the terminal can
 *  answer, or a question read off its screen before its first turn;
 *  working on a turn (or with your message on its way); or at rest. */
export function leadActivity(o: { status: string; queued: number; sending: number; onScreen?: boolean }): "prompt" | "working" | "idle" {
  if (o.status === "needs_feedback" || o.onScreen) return "prompt";
  if (o.status === "running" || o.queued > 0 || o.sending > 0) return "working";
  return "idle";
}

/** Whether the chat reads the lead's screen for a question to answer in
 *  place: while it waits on a prompt (a permission, a choice), and before
 *  its first reply, when a question its hooks can't report (whether to
 *  trust a new folder) may be holding it up. */
export function readsScreen(o: { status: string; replied: boolean }): boolean {
  return o.status === "needs_feedback" || (o.status === "running" && !o.replied);
}

/** The lead whose raw terminal you asked for ("Open terminal" in its chat),
 *  once the open thread changes: kept only while that lead is still the one
 *  open, so coming back to it any way (its pet, its project, Recent, ⌘[)
 *  opens its chat again rather than its terminal. */
export function leadTerminalKept(terminal: string | null, selected: { Agent: string } | { Terminal: string } | null): string | null {
  return terminal && selected && "Agent" in selected && selected.Agent === terminal ? terminal : null;
}

/** How long the lead can go quiet between replies and still be in one run. */
export const RUN_GAP_S = 10 * 60;

/** The keys of the lead's replies that start a run, as a messaging app
 *  groups them: the avatar shows beside these only. Anything else in
 *  between (your message, an event, a task card, an ask), or a gap of more
 *  than ten minutes, ends a run. */
export function runStarts(items: readonly ChatItem[]): Set<string> {
  const out = new Set<string>();
  let prev: ChatItem | null = null;
  for (const it of items) {
    if (it.kind === "pet" && !(prev?.kind === "pet" && it.at - prev.at <= RUN_GAP_S)) out.add(it.key);
    prev = it;
  }
  return out;
}

/** A lead's reply split into what it says and the questions it passes on to
 *  you: lines that start `ASK_USER:` (the answer a lead gives a thread it
 *  can't answer for you, which it sometimes says in the chat too). The
 *  marker is for agents; the chat shows each as a question of its own. */
export function splitAsks(text: string): { body: string; asks: string[] } {
  const asks: string[] = [];
  // A QUESTION line (S149), where there's no desk to put it on.
  const named = new Map(deskLines(text).flatMap((s) => (s.kind === "question" ? [[s.line, s.q] as const] : [])));
  const body = text
    .split("\n")
    .filter((line, i) => {
      const own = named.get(i);
      if (own) {
        const options = own.options.map((o) => `- **${o.letter}** ${o.label}${o.detail ? `: ${o.detail}` : ""}`);
        asks.push([`**${own.name}.** ${own.text}`, ...(options.length ? ["", ...options] : [])].join("\n"));
        return false;
      }
      const m = /^\s*(?:[-*]\s+)?(?:\*\*|__)?ASK_USER:(?:\*\*|__)?\s*(.*)$/.exec(line);
      if (!m) return true;
      const q = m[1].replace(/^(?:\*\*|__)\s*/, "").trim();
      if (q) asks.push(q[0].toUpperCase() + q.slice(1));
      return false;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { body, asks };
}

/** A reply without the line saying whether its thread can be closed: this
 *  chat never is, and what waits on you is in its decisions. */
export function withoutClose(text: string): string {
  if (!readCard(text).verdict) return text;
  return text.trimEnd().split("\n").slice(0, -1).join("\n").trimEnd();
}

/** The chat as the desk shows it (S149): what you said and what the lead
 *  said back. Its replies to events, and to another thread's question, are
 *  notes for the log. */
export function deskTalk(items: readonly ChatItem[]): { talk: ChatItem[]; notes: Extract<ChatItem, { kind: "pet" }>[] } {
  const talk: ChatItem[] = [];
  const notes: Extract<ChatItem, { kind: "pet" }>[] = [];
  let mine = false;
  for (const it of items) {
    if (it.kind === "me") {
      mine = true;
      talk.push(it);
    } else if (it.kind === "event") {
      mine = false;
      const body = it.answer && splitAsks(it.answer.text).body;
      if (body) notes.push({ kind: "pet", key: `p${it.answer!.n}`, n: it.answer!.n, text: it.answer!.text, at: it.at });
    }
    else if (it.kind === "pet") {
      // Its questions are on the desk: only what else it said is talk.
      const text = withoutList(splitAsks(it.text).body);
      if (mine && text) talk.push({ ...it, text });
      else if (mine) continue;
      else if (splitAsks(it.text).body) notes.push(it);
    }
  }
  return { talk, notes };
}
