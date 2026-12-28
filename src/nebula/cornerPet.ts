// The pet in the window's corner (S157, CornerPet.tsx): say what you want and
// it goes to the right place. This is the pure part, kept free of the app so
// its tests run under plain Node: which agent and model the words ask for,
// and where the message goes (a command, a task in a project, the assistant,
// or an idea that's in no project yet). Both are shown under the box before
// anything is sent, so a wrong guess is seen and not acted on.
import { parseIntent, type Action } from "./intent.ts";
import { helperSaid, NO_THANKS } from "./paletteAsk.ts";
import { leadAway, leadNamed, noLead, spoken } from "./leadNamed.ts";
import { changesByLetter } from "./petWords.ts";
import type { QuickTargets } from "./quickEntry.ts";
import { answersIn } from "./replycard.ts";
import type { AgentKind } from "./types";

// ---- which model ----

/** An agent, model and effort for one new thread; unset is Settings'. */
export interface SaidLaunch {
  kind: AgentKind;
  model?: string;
  effort?: string;
}

/** A model Codex offers (codex_models.rs), in Codex's own order, newest first. */
export interface CodexModel {
  slug: string;
  name?: string | null;
  line?: string | null;
  efforts: string[];
  /** The level it runs at when nothing asks for another. */
  defaultEffort?: string | null;
}

export const AGENT_WORDS: Record<string, AgentKind> = { claude: "claude", codex: "codex", cursor: "cursor", opencode: "open_code", muse: "muse" };
export const CLAUDE_WORDS = ["opus", "sonnet", "haiku", "fable"];
const EFFORTS: Partial<Record<AgentKind, string[]>> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["minimal", "low", "medium", "high", "xhigh"],
};
const ANY_EFFORT = new Set(["minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
const FILLER = new Set(["a", "an", "at", "on", "in", "gpt", "effort", "thinking", "reasoning", "agent", "thread"]);
/** What comes before an agent's name when it's being asked for. */
const ASKS = /(^|[\s,.;:])(?:with|using|use|via|get|have|ask|tell|start|on)\s+/gi;

/** The last part of a Codex model's name: "gpt-6.3-astra" is "astra". */
export const codexName = (slug: string) => /^gpt-(\d+(?:\.\d+)?)-([a-z]+)$/.exec(slug);

/** The agent the words ask for ("with Codex Astra on medium", "get Opus to
 *  …"), and the words without that part, for working out where they go.
 *  Null when they name none. It only counts when the phrase ends there or
 *  goes on with "to", so "on Claude's homepage" isn't one. */
export function saidLaunch(text: string, codex: readonly CodexModel[] = []): { launch: SaidLaunch; rest: string } | null {
  for (const m of text.matchAll(ASKS)) {
    const from = m.index + m[0].length;
    const words = [...text.slice(from).matchAll(/[^\s,;:]+/g)];
    let kind: AgentKind | null = null;
    let model: string | undefined;
    let name: string | null = null;
    let version: string | null = null;
    let effort: string | undefined;
    let end = from;
    let i = 0;
    for (; i < words.length; i++) {
      const gap = text.slice(end, from + words[i].index);
      if (i > 0 && /[,;:]/.test(gap)) break;
      const raw = words[i][0].toLowerCase();
      const w = raw.replace(/[.!?]+$/, "");
      const slug = codex.find((c) => c.slug === w);
      if (slug) {
        kind = "codex";
        model = slug.slug;
      } else if (AGENT_WORDS[w]) kind = AGENT_WORDS[w];
      else if (CLAUDE_WORDS.includes(w)) {
        kind = "claude";
        model = w;
      } else if (codex.some((c) => codexName(c.slug)?.[2] === w)) {
        kind = "codex";
        name = w;
      } else if (/^\d+(\.\d+)?$/.test(w)) version = w;
      else if (ANY_EFFORT.has(w)) effort = w;
      else if (!FILLER.has(w)) break;
      // "Codex on storefront": that "on" is the project's.
      if (!/^(?:on|in|at|an?)$/.test(w)) end = from + words[i].index + words[i][0].length;
      if (raw !== w) {
        i++;
        break;
      }
    }
    if (!kind) continue;
    const tail = text.slice(end);
    const goesOn = /^\s+to\s+/i.exec(tail);
    if (!goesOn && !/^\s+(?:on|in)\s+(?!the\b|an?\b)\S/i.test(tail) && !/^\s*([,;:.!?]|$)/.test(tail) && !/[.!?]$/.test(text.slice(0, end))) continue;
    const found = name ? codex.find((c) => {
      const n = codexName(c.slug);
      return n?.[2] === name && (!version || n[1] === version);
    }) : undefined;
    if (kind === "codex" && found) model = found.slug;
    const levels = codex.find((c) => c.slug === model)?.efforts ?? EFFORTS[kind] ?? [];
    const launch: SaidLaunch = { kind, ...(model ? { model } : {}), ...(effort && levels.includes(effort) ? { effort } : {}) };
    const before = text.slice(0, m.index).trimEnd();
    const after = tail.slice(goesOn?.[0].length ?? 0).replace(/^\s*[,;:.!?]+\s*/, "").trim();
    return { launch, rest: [before, after].filter(Boolean).join(" ") };
  }
  return null;
}

// ---- where it goes ----

export type PetTarget = { to: "idea" } | { to: "assistant" } | { to: "lead" } | { to: "project"; id: string };

export type PetRoute =
  | { to: "nothing" }
  /** `text` is what the thread is told. */
  | { to: "idea"; text: string }
  | { to: "project"; id: string; name: string; text: string }
  | { to: "assistant"; text: string; answers?: true }
  /** The top lead, asked for by name. */
  | { to: "lead"; text: string; answers?: true }
  /** A project's lead, by its project's name. */
  | { to: "projectLead"; name: string; agentId: string; text: string; open?: true }
  /** The assistant's machine can't be reached. `keep`: it stands on its own,
   *  so the pet's box can have it wait and go when it's back. */
  | { to: "away"; machine: string; keep?: true }
  /** Nobody runs who could answer: nothing is sent. */
  | { to: "nobody"; line: string; settings?: true; quiet?: true }
  /** The chat of one of them. */
  | { to: "open"; who: "assistant" | "lead" }
  | { to: "do"; action: Action; line: string }
  /** Several things match, or it needs a second look: ⌘K opens on the words. */
  | { to: "palette"; line: string };

const QUESTION = /^(what|what's|whats|which|who|who's|when|where|why|how|how's|is|are|am|was|were|did|has|have (?:you|we|i|they|the|any)|can|could|should|would|do(?= (?:i|we|you|they|the|these|those|any|my|our)\b)|does|will|any|anything|tell me|(?:i'?m )?wondering|stop(?! motion)|remember(?= (?:that|to|i)\b)|note(?= (?:that|down)\b)|schedule (?:an?|the|it|this|that|my)|status update|update me|brief me|fill me in|go over|find out (?:what|which|who|when|where|why|how|if|whether)|show (?:me|the (?:open|latest|failing|status|list)\b)|(?:i'd like|i want|i need) (?:an?|the) (?:summary|update|status|list)|(?:an? )?(?:summary|update) (?:of|on)|give me|remind me|let me know|i (?:need|want|would like) to know|i'd like to know|i wonder|check (?:what|which|who|when|where|why|how|if|whether)|status(?=\s*(?:$|[?.!]|of\b|on\b|(?:update|report)\s*[?.!]?$))|list|summari[sz]e|catch me up)\b/i;
/** A word about work there already is, not something new to start. */
const COMMAND = /^(?:go ahead and\s+)?(?:(?:don['’]?t|do not)\s+(?:merge|start|stop|close|send|touch|do)\b|(?:merge|approve|review|continue|resume|finish|close|check|restart|look (?:at|into)|see|explain)\s+(?:the|that|this|it|them|my|all|both|pr|prs|#?\d+|open|what|which|who|how|why|if|whether)\b|(?:publish|update|rebase|clean up|archive|deploy|release|ship|rerun|retry|undo|revert|merge|delete|remove|find|run|rebuild|send|restart|review|close)\s+(?:the|that|this|these|those|it|them|my|our|all|any|every(?:thing)?|both|pr|prs|#?\d+|open)\b|ping me\b|ask\s+(?:the\s+)?\S+\s+(?:how|what|if|whether|to|for)\b|(?:recap|update|status|help|continue|explain|go on)\s*[.!]?$|keep going|carry on|make a note|add\b.*\bto (?:my|the) (?:list|notes?)\b|put\b.*\bon (?:my|the) list\b)/i;
/** Manners, or a change of mind: nothing to start, and nobody to wake for it. */
const SMALL_TALK = /^(?:(?:thanks|thank you|thx|cheers|never\s?mind|cancel(?: that| it)?|forget it|stop|great|nice(?: one)?|cool|perfect|awesome|got it|good (?:job|work|morning|night)|hello|hi|hey)(?:\s+(?:so much|a lot|again|then|there))?[\s,.!]*)+$/i;
/** "Yes, use Opus", to a question that's open. */
const YES_NO = /^(?:yes|yeah|yep|no|nope)\b/i;
/** Only an answer: "1 A, 2 B", "one a", "yes". Never an idea or a task. */
const ANSWER = /^(?:(?:(?:number\s+)?(?:\d{1,2}|one|two|three|four|five|six)\s*[:.)]?\s*[a-z](?![\w'’])[\s,.;&]*(?:and\s+)?)+|(?:yes|yeah|yep|no|nope|ok|okay|sure|go ahead|do it|sounds good|both|neither)(?:[\s,]+(?:please|thanks|thank you|go ahead|do it))*[\s.!]*)$/i;
/** Work asked for as a question: "can you fix the login in storefront". */
const REQUEST = /^(?:can|could|would|will) you\b(?!\s+(?:please\s+)?(?:tell|say|show|explain|check|remind|list|summari[sz]e)\b)/i;
/** What a sentence opens with before it gets to it: "so what should I do next". */
const OPENER = /^(?:(?:(?:good\s+)?(?:morning|afternoon|evening)|hey|hi|so|ok|okay|and|um|uh|well|also|quick (?:question|one)|please|wait|hmm|sorry|actually|let['’]?s)\b[\s,]*)+/i;
/** Said back to a question that's open, however long ago it asked. */
const REPLY = /^(?:(?:wait|hmm|well|ok|okay|so|sorry|actually|no|um|uh)[\s,]+)*(?:explain|elaborate|say more|i (?:don'?t|do not) (?:know|mind|care|understand|get)|(?:i'?m )?not sure|you (?:choose|decide|pick)|your (?:call|pick|choice)|up to you|skip(?: it| that| this)?\s*[.!]?$|whichever|whatever|either|neither|both|none of|the (?:first|second|third|last|other|former|latter)(?: one| option)?\s*[.!]?$|later\s*[.!]?$|not (?:now|yet)|hold (?:on|off)|leave it|it depends|depends)\b/i;
/** Said while you're talking with someone, this is still a new idea. */
const NEW_IDEA = /^(?:(?:an?|new|another)\s+)*idea\b/i;
/** Words for whoever minds the work, even naming a project: "merge the storefront PR", "don't touch storefront tonight". */
const MINDS = /^(?:(?:go ahead and\s+)?(?:merge|approve|close|archive|delete|restart)\s|(?:don['’]?t|do not|never)\s|(?:make a |take a )?note\b|remember\b|(?:ask|tell|message)\s+(?:the\s+)?.{1,40}?\blead\b)/i;
/** Something new to make, by how it's said: "a …", "build me a …", "the cart should …". */
const IDEA_SHAPED = /^(?:(?:an?|another|new|some)\s|(?:my\s+)?ideas?\b|(?:i have|i've got|here'?s) (?:an|another) idea\b|(?:build|make|create|design|prototype|sketch|mock up|add)\s+(?:me\s+)?(?:an?|another|new|some|the ability)\s|what if|(?:how|what) about (?:an?|another|some|making|building|adding)\b)|(?<!\b(?:the|this|that|my|our|your|phone|mac|web)\s)\b(?:app|game|tracker|widget)\b|^[^?]*\b(?:should|could)\b[^?]*$/i;
/** Plainly yours to do, not to make: "I should call mum tonight", "a reminder to pay rent", "the invoices should go out Friday". Any other should or could is still an idea. */
const ERRAND = /^(?:i (?:really |probably )?(?:should|must|need to|have to|ought to) |(?:set |make |add )?(?:me )?an? (?:reminder|note) (?:to |that i (?:should|need to) ))(?:call|phone|ring|text|email|e-mail|message|book|pay|buy|renew|cancel|chase|reply to|get back to|pick up|collect|post)\s(?!.*\b(?:app|game|tracker|widget|website|web|site|page|tool)\b)|^the \w+ should (?:go out|be (?:sent|paid|posted|renewed|booked)) (?:\w+ )?(?:today|tonight|tomorrow|next week|\w+day)[\s.!]*$|^(?:make|write) (?:me )?(?:a|my) (?:(?:to-?do|shopping) list|plan for (?:today|tonight|tomorrow|the (?:day|week|weekend)|\w+day))[\s.!]*$/i;
const IDEA = /^(what if|(?:how|what) about (?=(?:an?|another|some|making|building|adding)\b)|(an?\s+)?idea\b)/i;

/** Whether `s` still means what it did hours later: a question, or an order
 *  or a sentence that says what it's about. "B", "yes please" and "the second
 *  one" are to something. Only so they aren't kept for nothing: what's
 *  kept answers no card, whatever it says (wroteBefore in heldAsks.ts). */
export function standsAlone(s: string): boolean {
  if (ANSWER.test(s) || changesByLetter(s) || /^\W*\d{1,2}\s*[a-z]\b/i.test(s) || Object.keys(answersIn(s)).length) return false;
  if (/\?\W*$/.test(s)) return true;
  if (YES_NO.test(s)) return false;
  if (s.split(/\s+/).length > 4) return true;
  return (isQuestion(s) || isOrder(s)) && !/\b(?:it|that|this|them|those|these|one|both)\b/i.test(s) && /\s/.test(s);
}

/** Something to do about work there already is: "merge the login fix". */
export const isOrder = (text: string) => COMMAND.test(text.trim().replace(OPENER, ""));

/** Words asking something, which the assistant answers; "what if…" is an idea. */
export const isQuestion = (text: string) => {
  const t = text.trim().replace(OPENER, "");
  return !IDEA.test(t) && (QUESTION.test(t) || helperSaid(t)?.kind === "ask" || /\?["')\]]*$/.test(t));
};

/** Work asked for as a question: "can you fix the login?". */
export const isRequest = (text: string) => REQUEST.test(text.trim().replace(OPENER, ""));

/** Only an answer to something: "1 A, 2 B", "yes". */
export const isAnswer = (text: string) => ANSWER.test(text.trim());

/** The project the words name, and the words without its "in storefront,".
 *  `lead`: only when they start with it. */
function inProject(text: string, projects: QuickTargets["projects"], lead = false): { id: string; name: string; text: string } | null {
  const byLength = [...projects].filter((p) => spoken(p.name)).sort((a, b) => b.name.length - a.name.length);
  for (const p of byLength) {
    const at = `@?${spoken(p.name)}(?:\\s+(?:project|repo|app))?`;
    const first = new RegExp(`^(?:(?:in|for)\\s+(?:the\\s+)?${at}\\s*[,:]?|@${spoken(p.name)}\\s*[,:]?|${spoken(p.name)}\\s*:)\\s+(\\S[\\s\\S]*)$`, "i").exec(text);
    if (first) return { id: p.id, name: p.name, text: first[1] };
    if (!lead && new RegExp(`\\s(?:in|on|to|for)\\s+(?:the\\s+)?${at}\\s*[.!?]?$|(?:^|\\s)${spoken(p.name)}['’]s\\s`, "i").test(text)) return { id: p.id, name: p.name, text };
  }
  // "Storefront needs a dark mode"; "a storefront for my mum" is an idea.
  if (!lead && !IDEA.test(text))
    for (const p of byLength) if (new RegExp(`(?<![\\w-])(?<!\\b(?:an?|another|new|my|like)\\s+)${spoken(p.name)}(?![\\w-])`, "i").test(text)) return { id: p.id, name: p.name, text };
  return null;
}

/** Every project `text` names, the longest names first, so "link app" isn't
 *  "link" too. "A storefront for my mum" names none. */
export function inProjects(text: string, projects: readonly { id: string; name: string }[]): string[] {
  let left = text;
  const out: string[] = [];
  for (const p of [...projects].filter((x) => spoken(x.name)).sort((a, b) => b.name.length - a.name.length)) {
    const name = new RegExp(`(?<![\\w-])(?<!\\b(?:an?|another|new|my|like)\\s+)${spoken(p.name)}(?![\\w-])`, "gi");
    if (!name.test(left)) continue;
    out.push(p.id);
    left = left.replace(name, " ");
  }
  return out;
}

/** The project `text` opens with ("in storefront, fix the badge"), and what's asked there. */
export const opensIn = (text: string, projects: QuickTargets["projects"]) => inProject(text.trim(), projects, true);

/** Where `text` goes. A target picked by hand wins; else a command ⌘K would
 *  run, else a project it names, else a question to the assistant when one
 *  runs, else it's a new idea. `talking`: who you're talking with here, so
 *  what you say next is to them, unless it asks for a start: it names an
 *  agent, opens with a project ("in storefront, …"), or is "an idea".
 *  `asking`: who has a question open, for a bare "1 A" or "yes".
 *  `answering`: it picks an option that's up, whatever else it says. */
export function petRoute(text: string, t: QuickTargets, picked: PetTarget | null, codex: readonly CodexModel[] = [], talking: "assistant" | "lead" | null = null, asking: "assistant" | "lead" | null = null, answering = false): PetRoute {
  const ask = (words: string): PetRoute | null => (t.away ? { to: "away", machine: t.away, ...(canWait(text.trim()) ? { keep: true as const } : {}) } : t.assistant ? { to: "assistant", text: words } : null);
  const canWait = (s: string) => !answering && standsAlone(s);
  const nobody = (): PetRoute => ({ to: "nobody", line: t.starting ? `The assistant isn't up yet. ${t.starting}` : "No assistant is on to answer" });
  const said = text.trim();
  if (!said) return { to: "nothing" };
  if (picked) {
    if (picked.to === "idea" || (picked.to === "lead" && t.lead)) return { to: picked.to, text: said };
    const asked = picked.to === "assistant" ? ask(said) : null;
    if (asked) return asked;
    const p = picked.to === "project" ? t.projects.find((x) => x.id === picked.id) : undefined;
    if (p) return { to: "project", id: p.id, name: p.name, text: said };
  }
  // The model's words are kept in what's sent: only the routing skips them.
  const launch = saidLaunch(said, codex);
  const rest = launch?.rest || said;
  const helper = helperSaid(rest);
  if (helper?.kind === "thanks" || helperSaid(said)?.kind === "thanks") return { to: "nobody", line: NO_THANKS, quiet: true };
  if (answering || ANSWER.test(said) || (asking && YES_NO.test(said))) {
    const mark = asking ? { answers: true as const } : {};
    if ((talking ?? asking) === "lead" && t.lead) return { to: "lead", text: said, ...mark };
    const to = ask(said) ?? nobody();
    return to.to === "assistant" ? { ...to, ...mark } : to;
  }
  if (!talking && SMALL_TALK.test(said)) return { to: "nobody", line: "Say an idea, a task or a question", quiet: true };
  if (helper?.kind === "open" && (helper.who === "lead" ? t.lead : t.assistant)) return { to: "open", who: helper.who };
  if (helper?.kind === "settings") return { to: "nobody", line: "That's in the assistant's settings", settings: true };
  if (helper?.kind === "ask") return helper.who === "assistant" ? (ask(said) ?? nobody()) : t.lead ? { to: "lead", text: said } : { to: "nobody", line: "The top lead isn't running" };
  const minder = t.leads && leadNamed(rest, t.projects);
  if (minder) {
    const l = t.leads!.find((x) => x.id === minder.project.id);
    if (l?.away) return { to: "nobody", line: leadAway(l), quiet: true };
    return l ? { to: "projectLead", name: l.name, agentId: l.agentId, text: said, ...(minder.open ? { open: true } : {}) } : { to: "nobody", line: noLead(minder.project.name), quiet: true };
  }
  if (t.world && !rest.includes("\n")) {
    // "Will you start a task in storefront to…" is the command it asks for.
    const intent = parseIntent(rest.replace(/^(?:please|(?:can|could|would|will) you(?: please)?)\s+/i, ""), t.world);
    if (intent.kind === "do" && intent.action.kind === "startTask") {
      const a = intent.action;
      if (a.brief.trim()) return { to: "project", id: a.project, name: a.projectName, text: a.brief };
    } else if (intent.kind === "do") return intent.confirm ? { to: "palette", line: intent.line.replace(/ · ↩ twice$/, "") } : { to: "do", action: intent.action, line: intent.line };
    if (intent.kind === "pick") return { to: "palette", line: `Several match “${intent.name}”` };
  }
  // "What's failing in storefront?" asks; "in storefront, why…" is for a thread there.
  const asks = !launch && isQuestion(rest) && !REQUEST.test(rest);
  // A few words with its question up are for it, if they name no project and don't open as an idea does.
  const short = rest.split(/\s+/).length <= 4 && !/^(?:an?|new|another|idea)\b/i.test(rest) && !inProject(rest, t.projects);
  const to = talking ?? (asking && (REPLY.test(rest) || short) ? asking : null);
  const back = !!to && (!launch || (!!asking && (!launch.rest.trim() || short))) && !NEW_IDEA.test(rest);
  const helps = (t.assistant || t.away) && !launch;
  const plain = rest.replace(OPENER, "");
  const named = inProject(rest, t.projects, asks || back || (!!helps && MINDS.test(plain)));
  if (named) return { to: "project", id: named.id, name: named.name, text: inProject(said, t.projects)?.text ?? said };
  // With an assistant on, only what's worded as something new to make starts a thread of its own.
  if (!back && !isQuestion(rest) && (!helps || (IDEA_SHAPED.test(plain) && !COMMAND.test(plain) && !ERRAND.test(plain)))) return { to: "idea", text: said };
  return to === "lead" && t.lead ? { to: "lead", text: said } : (ask(said) ?? nobody());
}

/** Where it goes, in the line under the box. `waits`: this box has what the
 *  assistant can't be told now wait for it (the pet's does). */
export function petLine(r: PetRoute, t: QuickTargets, waits = false): string {
  switch (r.to) {
    case "nothing":
      return "";
    case "idea":
      return "Starts a new idea, in no project";
    case "project":
      return `Starts a task in ${r.name}`;
    case "assistant":
      return `${r.answers ? "Answers" : "Asks"} ${t.assistant ?? "the assistant"}`;
    case "lead":
      return r.answers ? "Answers the top lead" : "Asks the top lead";
    case "projectLead":
      return r.open ? `Opens ${r.name}'s lead` : `Asks ${r.name}'s lead`;
    case "away":
      return t.connecting
        ? `Connecting to ${r.machine}…${r.keep && waits ? " This goes once it is" : ""}`
        : r.keep && waits
          ? `${r.machine} can't be reached. This goes to the assistant when it's back`
          : `${r.machine} can't be reached, so the assistant can't answer`;
    case "open":
      return r.who === "lead" ? "Opens the top lead's chat" : "Opens the assistant's chat";
    case "nobody":
    case "do":
      return r.line;
    case "palette":
      return `${r.line} · ↩ opens ⌘K`;
  }
}

// ---- how it looks ----

export type PetMoodNow = "needs" | "ready" | "working" | "idle";

/** What the pet shows for every thread together: one that needs you over
 *  one that's ready, over one still working. */
export function petMood(b: { needs: readonly unknown[]; done: readonly unknown[]; working: readonly unknown[] }): { mood: PetMoodNow; count: number } {
  if (b.needs.length) return { mood: "needs", count: b.needs.length };
  if (b.done.length) return { mood: "ready", count: b.done.length };
  if (b.working.length) return { mood: "working", count: b.working.length };
  return { mood: "idle", count: 0 };
}

/** What an idea's thread is told with it. */
export const IDEA_NOTE =
  "This is a new idea that isn't in a project yet. Think it through with me before building anything. If you write files, put them in a new folder of their own here, named after the idea.";
