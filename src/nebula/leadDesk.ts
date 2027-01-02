// The lead's desk (S149): what a project's lead needs from you, as questions
// with a name that each stay one question however often the lead speaks. The
// lead writes QUESTION, SETTLED and NOW lines; your answer goes back as one
// [observatory] line carrying the question's name and words. Both sit in the
// lead's transcript, so this file reads the whole desk out of it, the same on
// any machine; leadDeskStore.ts keeps what a long transcript has dropped.
// A lead that hasn't been told of these lines yet still has a desk: its
// latest "Needs you" list is read as questions too. Kept free of the app so
// its tests run under plain Node.
import { splitOption, type Option } from "./askOptions.ts";
import { LINE_PREFIX } from "./lead.ts";
import { DECLINE, ENDS_MARKED, MARKED, readCard, suggested, type Ask } from "./replycard.ts";
import { changeIn } from "./stripMenus.ts";
import { textCache } from "./textCache.ts";
import type { Entry } from "./transcript";

export type DeskEntry = Pick<Entry, "n" | "kind" | "text" | "at">;

/** When something was said: its time (Unix seconds), its entry, its line. */
export type Seq = [at: number, n: number, line: number];

export interface DeskQuestion {
  /** Its name in lower case: what the lead and your answers know it by. */
  id: string;
  /** Its name as written, short enough to say: "Cart retries". */
  name: string;
  text: string;
  why?: string;
  /** What happens while you don't answer. */
  wait?: string;
  /** The PR or branch it's about: "#128", "cart-sync". */
  about?: string;
  options: Option[];
  /** The letter the lead would pick. */
  pick?: string;
  /** When it was first asked, and last changed (Unix seconds). */
  askedAt: number;
  changedAt: number;
  state: "open" | "answered" | "settled";
  /** What you answered, or why the lead took it off. */
  outcome?: string;
  /** You asked for more context, and it hasn't been asked again since. */
  unclear?: boolean;
  /** That request hasn't reached the lead yet. */
  onItsWay?: boolean;
  /** Read from a "Needs you" list, not a QUESTION line: the lead doesn't
   *  know it by name, so it stands only until the next list. */
  listed?: boolean;
  seq: Seq;
  /** The line that first asked it: its place among the others. */
  first: Seq;
}

export interface Desk {
  /** The lead's one line on where things stand, and when it said it. */
  now: { text: string; at: number; seq: Seq } | null;
  questions: DeskQuestion[];
}

export const EMPTY_DESK: Desk = { now: null, questions: [] };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** Double quotes count as single ones: `quoted` sends them so. */
export const questionId = (name: string) => oneLine(name).toLowerCase().replace(/"/g, "'");
const after = (a: Seq, b: Seq) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// ---- the lead's lines ----

const FENCE = /^\s*(```|~~~)/;
const LEAD_IN = /^\s*(?:[-*•]\s+)?/;
const QUESTION = /^QUESTION ([^:|]{1,60}): (\S.*)$/;
const SETTLED = /^SETTLED ([^:|]{1,60})(?:: (.*))?$/;
const NOW = /^NOW: (\S.*)$/;
/** A line the desk takes out of the lead's words, well-formed or not. */
export const DESK_LINE = /^(?:QUESTION [^:|]+:|SETTLED [^:|]+(?::|$)|NOW:)/;

type Said =
  | { kind: "question"; line: number; q: Omit<DeskQuestion, "askedAt" | "changedAt" | "state" | "seq" | "first"> }
  | { kind: "settled"; line: number; id: string; why: string }
  | { kind: "now"; line: number; text: string };

/** "A keep retrying: it tries every minute (my pick)" as an option. */
function readOption(part: string, at: number): { option: Option; pick: boolean } | null {
  const letter = String.fromCharCode(65 + at);
  const m = /^(?:\*\*)?([A-H])(?:\*\*)?[:.)]?\s+(\S.*)$/.exec(part);
  if (!m || m[1] !== letter) return null;
  const pick = MARKED.test(m[2]) || ENDS_MARKED.test(m[2]);
  const label = oneLine(m[2].replace(MARKED, "").replace(ENDS_MARKED, ""));
  if (!label) return null;
  const option: Option = { letter, label };
  splitOption(option);
  return { option, pick };
}

/** What a reply says to the desk, in order, outside code fences. A question
 *  with a single option isn't a choice: it's taken as words. */
export const deskLines = textCache((text: string): Said[] => {
  const out: Said[] = [];
  let fenced = false;
  text.replace(/\r\n?/g, "\n").split("\n").forEach((raw, line) => {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const s = raw.replace(LEAD_IN, "").trimEnd();
    let m: RegExpMatchArray | null;
    if ((m = s.match(NOW))) out.push({ kind: "now", line, text: oneLine(m[1]) });
    else if ((m = s.match(SETTLED))) out.push({ kind: "settled", line, id: questionId(m[1]), why: oneLine(m[2] ?? "") });
    else if ((m = s.match(QUESTION))) {
      const [words, ...parts] = m[2].split(/\s+\|\s+/);
      const q: Extract<Said, { kind: "question" }>["q"] = { id: questionId(m[1]), name: oneLine(m[1]), text: oneLine(words), options: [] };
      for (const part of parts.map(oneLine)) {
        const f = /^(why|wait|about):\s*(\S.*)$/i.exec(part);
        if (f) {
          q[f[1].toLowerCase() as "why" | "wait" | "about"] = f[2];
          continue;
        }
        const got = readOption(part, q.options.length);
        if (!got) continue;
        q.options.push(got.option);
        if (got.pick) q.pick = got.option.letter;
      }
      if (q.options.length === 1) {
        const [only] = q.options;
        q.text = `${q.text} ${only.label}${only.detail ? `: ${only.detail}` : ""}`;
        q.options = [];
        delete q.pick;
      }
      out.push({ kind: "question", line, q });
    }
  });
  return out;
});

/** A "Needs you" item as a question, named by its first few words. */
function listed(a: Ask, pick: string | undefined): Extract<Said, { kind: "question" }>["q"] {
  const bold = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)\s*(.*)$/s.exec(a.text);
  const [, first, rest] = bold ?? /^(.*?[?.!])(?:\s+(.*))?$/s.exec(a.text) ?? [a.text, a.text, ""];
  const why = oneLine(rest ?? "").replace(/^[—–:-]+\s*/, "");
  const name = oneLine(first).replace(/[?.!:]+$/, "");
  return { id: questionId(name), name, text: oneLine(first), ...(why ? { why } : {}), options: a.options, ...(pick ? { pick } : {}), listed: true };
}

/** A reply without its "Needs you" list and close verdict, for where the
 *  desk already shows the list as questions. */
export function withoutList(text: string): string {
  const out: string[] = [];
  let cut = false;
  for (const line of text.split("\n")) {
    const head = /^\s*(?:#{1,4}\s*)?(?:\*\*|__)(Needs you|Decisions?|Details)\b/i.exec(line)?.[1];
    if (head) cut = head.toLowerCase() !== "details";
    const verdict = /^\s*(?:\*\*)?(?:✅|🟠|🔴)\s*(?:\*\*)?(?:Safe to close|Keep open|Don['’]t close)/u.test(line);
    if (!cut && !verdict) out.push(line);
  }
  return out.join("\n").trim();
}

// ---- your answers ----

const ANSWERED = /^the user answered "([^"]+)": (.*)$/;
const UNCLEAR = /^the user didn't follow "([^"]+)"/;
const ASKED = " (your question: ";

const quoted = (name: string) => `"${name.replace(/"/g, "'")}"`;

/** An answer in words: the option's letter and label, then your note. */
export function answerWords(q: Pick<DeskQuestion, "options">, pick: string, note = ""): string {
  const said = oneLine(note);
  const o = q.options.find((x) => x.letter === pick);
  const picked = pick === DECLINE ? "none of these" : o ? `${o.letter}, ${o.label}` : oneLine(pick);
  if (!picked) return said;
  return said ? `${picked}. Note: ${said}` : picked;
}

/** Your answer as the lead gets it, whole: which question, what you said,
 *  and the question's own words, so it never has to count back. */
export const answerLine = (q: Pick<DeskQuestion, "name" | "text">, words: string) =>
  `${LINE_PREFIX}the user answered ${quoted(q.name)}: ${oneLine(words)}${ASKED}${q.text})`;

/** "More context" on a question: the lead asks it again with the background.
 *  One from a list has a sentence for a name, so it gets a short one. */
export const unclearLine = (q: Pick<DeskQuestion, "name" | "text" | "listed">) =>
  `${LINE_PREFIX}the user didn't follow ${quoted(q.name)} (your question: ${q.text}). They want more context, and haven't answered it. Check how it stands now: if it's over, write SETTLED and why. If not, ask it again as a QUESTION line ${q.listed ? "with a short name of two or three words" : "under the same name"}, for someone who hasn't seen the work: say what the thing is and how it came up, what each answer changes for them, and what happens if they wait.`;

/** An answer line in plain words, for the log and the phone. */
export function answerText(body: string): string | null {
  let m = ANSWERED.exec(body);
  if (m) return `You answered ${m[1]}: ${m[2].split(ASKED)[0]}`;
  m = UNCLEAR.exec(body);
  return m ? `You asked for more context on ${m[1]}` : null;
}

/** What you said in a message that carries Observatory's own lines to a lead:
 *  your answers, by the question's name, and anything you typed. Any other
 *  message is given back as it is. */
export function yourWords(text: string): string {
  const lines = text.replace(/<\/?pasted_content\b[^>]*>/g, "").split("\n");
  if (!lines.some((l) => l.startsWith(LINE_PREFIX))) return text;
  return lines
    .flatMap((l) => (l.startsWith(LINE_PREFIX) ? (answerText(l.slice(LINE_PREFIX.length))?.replace(/^You answered /, "") ?? []) : l))
    .join("\n")
    .trim();
}

// ---- the desk ----

/** Whether an entry of yours is another thread's `nebula ask`: the reply to
 *  it goes to that thread, so nothing in it is asked of you here. */
export const askedByThread = (text: string) => /^\s*(?:<pasted_content[^>]*>\s*)?\[question from session "/.test(text);

/** Where a thread's ask ends and a line typed in right behind it starts. */
const ASK_END = /Answer concisely; your reply is returned to the asking session\.(?:\s*<\/pasted_content\b[^>]*>)?\s*(?=\[observatory\] )/;

/** An entry of yours as its lines, one joined to the end of a thread's ask on
 *  a line of its own. `forThread`: the reply is only that thread's, as no
 *  answer of yours went in behind its question. */
function yourLines(text: string): { lines: string[]; forThread: boolean } {
  const asked = askedByThread(text);
  const end = asked ? ASK_END.exec(text) : null;
  if (!end) return { lines: text.split("\n"), forThread: asked };
  const at = end.index + end[0].length;
  const behind = text.slice(at).split("\n");
  const yours = behind.some((l) => l.startsWith(LINE_PREFIX) && answerText(l.slice(LINE_PREFIX.length)) !== null);
  return { lines: [...text.slice(0, at).trimEnd().split("\n"), ...behind], forThread: !yours };
}

const sameQuestion = (a: Pick<DeskQuestion, "text" | "options" | "why" | "wait">, b: typeof a) => {
  const key = (q: typeof a) => JSON.stringify([q.text, q.why ?? "", q.wait ?? "", q.options.map((o) => [o.label, o.detail ?? ""])]);
  return key(a) === key(b);
};

/** The desk after `entries`, on top of what was read before (`prior`).
 *  Reading the same entries again changes nothing: each question remembers
 *  the last line that touched it. */
export function readDesk(entries: readonly DeskEntry[], prior: Desk = EMPTY_DESK): Desk {
  // An id kept from an earlier version may still have its double quotes.
  const byId = new Map(prior.questions.map((q) => ({ ...q, id: questionId(q.id) })).map((q) => [q.id, q]));
  let now = prior.now;
  const touch = (id: string, seq: Seq, f: (was: DeskQuestion | undefined) => DeskQuestion | undefined) => {
    const was = byId.get(id);
    if (was && after(seq, was.seq) <= 0) return;
    const next = f(was);
    if (next) byId.set(id, { ...next, seq });
  };
  const ask = (q: Extract<Said, { kind: "question" }>["q"], seq: Seq) =>
    touch(q.id, seq, (was) => {
      // Asked again word for word: still the same question, answered or not.
      if (was && was.state !== "settled" && sameQuestion(was, q)) return { ...was, unclear: undefined };
      const { listed: _l, ...rest } = q;
      return { ...rest, ...(q.listed ? { listed: true } : {}), ...(was?.state === "open" ? { askedAt: was.askedAt, first: was.first } : { askedAt: seq[0], first: seq }), changedAt: seq[0], state: "open", seq };
    });
  /** The list before this moment no longer stands. */
  const dropListed = (seq: Seq, keep: ReadonlySet<string> = new Set()) => {
    for (const q of [...byId.values()])
      if (q.listed && q.state === "open" && !keep.has(q.id)) touch(q.id, seq, (was) => ({ ...was!, state: "settled", outcome: "Not asked again" }));
  };
  let forThread = false;
  for (const e of [...entries].sort((a, b) => a.n - b.n)) {
    if (e.kind === "you") {
      if (changeIn(e.text.trim())) continue;
      const yours = yourLines(e.text);
      forThread = yours.forThread;
      yours.lines.forEach((line, i) => {
        if (!line.startsWith(LINE_PREFIX)) return;
        const body = line.slice(LINE_PREFIX.length);
        const seq: Seq = [e.at, e.n, i];
        let m: RegExpMatchArray | null;
        if ((m = body.match(ANSWERED))) touch(questionId(m[1]), seq, (was) => was && { ...was, state: "answered", outcome: m![2].split(ASKED)[0], unclear: undefined });
        else if ((m = body.match(UNCLEAR))) touch(questionId(m[1]), seq, (was) => was && { ...was, unclear: true });
      });
      // Your own words after a list are how such a lead gets its answer.
      const words = e.text.trim();
      if (e.n > 0 && words && !words.startsWith(LINE_PREFIX) && !askedByThread(e.text)) dropListed([e.at, e.n, 0]);
      continue;
    }
    if (e.kind !== "claude" || forThread) continue;
    const said = deskLines(e.text);
    const questions = said.some((s) => s.kind === "question");
    if (said.length) dropListed([e.at, e.n, -1]);
    for (const s of said) {
      const seq: Seq = [e.at, e.n, s.line];
      if (s.kind === "question") ask(s.q, seq);
      else if (s.kind === "settled") touch(s.id, seq, (was) => was && { ...was, state: was.state === "answered" ? "answered" : "settled", outcome: was.state === "answered" ? was.outcome : s.why });
      else if (!now || after(seq, now.seq) > 0) now = { text: s.text, at: e.at, seq };
    }
    if (questions) continue;
    const card = readCard(e.text);
    if (!card.asks.length) continue;
    const picks = suggested(card);
    const list = card.asks.map((a) => listed(a, picks[a.n]));
    dropListed([e.at, e.n, 0], new Set(list.map((q) => q.id)));
    list.forEach((q, i) => ask(q, [e.at, e.n, i + 1]));
  }
  return { now, questions: kept([...byId.values()]) };
}

/** Closed questions remembered, so one asked again is known for the same. */
const KEEP_CLOSED = 60;
function kept(questions: DeskQuestion[]): DeskQuestion[] {
  const closed = questions.filter((q) => q.state !== "open").sort((a, b) => after(b.seq, a.seq)).slice(0, KEEP_CLOSED);
  const keep = new Set(closed);
  return questions.filter((q) => q.state === "open" || keep.has(q));
}

/** The open questions in the order they were first asked, so none moves as
 *  others come and go. */
export const openQuestions = (d: Desk | undefined): DeskQuestion[] =>
  (d?.questions ?? []).filter((q) => q.state === "open").sort((a, b) => after(a.first, b.first));

/** The closed ones, newest first. */
export const closedQuestions = (d: Desk | undefined): DeskQuestion[] =>
  (d?.questions ?? []).filter((q) => q.state !== "open").sort((a, b) => after(b.seq, a.seq));

/** A question as a mark of its words, so a pick made on one wording isn't
 *  sent as the answer to another. */
export const wordingOf = (q: DeskQuestion) => `${q.id}@${q.changedAt}:${q.seq[1]}`;

/** Open questions carried into a restarted lead's prompt. */
export function carriedQuestions(open: readonly DeskQuestion[]): string {
  if (!open.length) return "";
  const list = open.map((q) => `- ${q.name}: ${q.text}${q.options.length ? ` (${q.options.map((o) => `${o.letter} ${o.label}`).join(", ")})` : ""}`).join("\n");
  return `These questions from before you restarted are still on my desk. Don't ask them again; write SETTLED for any your notes say is over:\n${list}`;
}

// ---- answering by name ----

/** Something on the desk that takes an answer. */
export type Answerable = Pick<DeskQuestion, "name" | "options">;

/** Words that name a question and answer it, as you'd say them: "cart
 *  retries, B", "on cart retries: stop after five". A bare letter answers the
 *  one that's `showing`. Null when they don't start with an open question's
 *  name set off from the rest. */
export function spokenAnswer<T extends Answerable>(open: readonly T[], text: string, showing?: T): { q: T; pick: string } | null {
  const said = oneLine(text).replace(/^on\s+/i, "");
  const bare = /^(?:option\s+)?([a-h])[.!]?$/i.exec(said)?.[1].toUpperCase();
  if (bare) return showing?.options.some((o) => o.letter === bare) ? { q: showing, pick: bare } : null;
  const plain = (s: string) => oneLine(s).toLowerCase().replace(/[.!]+$/, "");
  for (const q of [...open].sort((a, b) => b.name.length - a.name.length)) {
    if (!said.toLowerCase().startsWith(questionId(q.name))) continue;
    const m = /^(\s*[:,–—-]\s*|\s+)(\S.*)$/.exec(said.slice(oneLine(q.name).length));
    if (!m) continue;
    const rest = plain(m[2]).replace(/^option\s+/, "");
    const o = q.options.find((x) => x.letter.toLowerCase() === rest || plain(x.label) === rest);
    if (o) return { q, pick: o.letter };
    // Any other words answer it only when they're set off from the name.
    if (/[:,–—-]/.test(m[1])) return { q, pick: m[2] };
  }
  return null;
}
