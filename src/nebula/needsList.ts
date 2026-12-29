// Everything a thread still needs from you, as one list kept through the
// thread: what each reply asked, question or step, until you answer it, do it
// or tick it off. A later reply that says nothing about it doesn't take it off
// the list. Pure, tested in tests/needsList.test.mjs; NeedsList.tsx shows it.
import { wroteBefore } from "./heldAsks.ts";
import { askKey } from "./askVersions.ts";
import { answersGiven, quotesOf } from "./openDecisions.ts";
import { emptyNote, onlyWait } from "./needsNote.ts";
import { CATCH_UP, readCard, replyQuote, type Ask, type Card } from "./replycard.ts";

export interface Need {
  /** The same thing while the thread's log is: its reply and place there. */
  id: string;
  /** The reply that asked it, how that starts, and when. */
  entry: number;
  quote: string;
  at: number;
  text: string;
  /** With its options, when it's a question; a step to do has none. */
  ask: Ask | null;
}

type Lines = readonly { n: number; kind: string; text: string; at?: number }[];

const ITEM = /^\s{0,1}(?:[-*+•]|(\d+)[.)])\s+(\S.*)$/;

/** Steps written under a Needs you outside its numbered questions: a list it
 *  opens with, any numbered one after ("**Forms** 1. …"), or, alone, its one
 *  line. Other bullets further down are the reply's own. */
export function noteSteps(card: Card): string[] {
  const note = card.asksNote;
  if (emptyNote(note) || onlyWait(note)) return [];
  const lines = note.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").split("\n");
  const out: string[] = [];
  let opening = true;
  for (const line of lines) {
    const m = ITEM.exec(line);
    if (m && (m[1] || opening)) out.push(m[2].trim());
    else if (line.trim() && !/^\s/.test(line)) opening = false;
  }
  if (out.length || card.asks.length) return out;
  const said = note.trim();
  return said.includes("\n") || /^(#|>|\||\*\*[^*]+\*\*:?$)/.test(said) ? [] : [said];
}

/** What it's called: "**Domain (closes Jan 4):** …" is Domain, however its
 *  aside has changed since. */
const withoutAside = (text: string) => text.replace(/^(\s*(?:\*\*|__)[^*_(]+?)\s*\([^)]*\)/, "$1");
const keyOf = (text: string) => askKey(withoutAside(text));
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const DID = /\b(?:done|did|submitted|sent|signed|finished|completed|approved|ticked|merged|installed|updated|paid|created|added|sorted|handled)\b/;
/** All that may stand beside it, with the step's own words: anything else
 *  ("but it says error", "tomorrow", "why was …") leaves it unsure. */
const PLAIN = new Set("i ve have has is are was were am m s we it that this these those the a an my to in on up off out of for with and all both everything them now just already also too today here there ok okay yes yep yeah cool alright great thanks thank you".split(" "));
/** Never plain, though the step may say them itself. */
const UNSURE = new Set("not no never t if when once until before after unless but will ll need needs should must get be error errors fail fails failed wrong again".split(" "));
/** "Was Payments added", a question whose mark was left off. */
const ASKING = /^(?:(?:ok|okay|and|so|yes) )*(?:is|are|was|were|did|do|does|has|have|am) /;
/** Whether these words only say it's done; `step` lends its own. */
function sure(said: string, step: string): boolean {
  if (!DID.test(said) || ASKING.test(said)) return false;
  const its = new Set(plain(step).split(" "));
  return said.split(" ").every((w) => !UNSURE.has(w) && (PLAIN.has(w) || DID.test(w) || its.has(w)));
}
/** What follows taking it back: "done, but it says error". */
const BUT = /^(?:and |then )?(?:but|except|though|although|however|only|still|it|says|got|gives|shows|not|no|nope|wait|oops|sorry|almost|hold on)\b/;
/** A question put off, not answered. */
const PUT_OFF = /^(?:i m |im )?(?:later|skip|pass|not (?:sure|yet|now)|unsure|undecided|tbd|idk|dunno|no idea|(?:i )?don t know|ask me later|remind me later)(?: (?:yet|now|for now|this|this one|it|about this|about it))*$/;
/** Still thinking, however it goes on. */
const THINKING = /^(?:i m |im |still )*thinking\b|^(?:i |i ll |ill |i m |im )?(?:let me|need to|have to|want to|going to|will|ll)? ?(?<=(?:let me|need to|have to|want to|going to|will|ll) )(?:think|ask|check|look|see|decide|get back)\b/;
const putOff = (said: string) => said.includes("?") || PUT_OFF.test(plain(said)) || THINKING.test(plain(said));
const OKAY = /^(?:(?:ok|okay|yes|yep|yeah|cool|alright|and|i|i ve|ive|just|also) )+/;
const BARE = /^(?:(?:its|it s|that s|thats|i m) )?(?:all )?(?:done|did it|did that|finished)(?: (?:it|that|now|all|them|both|everything))?$/;

/** Words that are only about whatever was just asked. */
const JUST = (said: string) => BARE.test(said) || /^(?:ok|okay|yes|yep|ready|go|next|continue)$/.test(said);
/** The words a step asks you to say once it's done. */
const cuesOf = (step: string) => [...step.matchAll(/\b(?:say|tell me|reply|type)\s+(?:me\s+)?["“]([^"”\n]+)["”]/gi)].map((m) => plain(m[1]));
/** More lines than this is something pasted, not you saying it. */
const PASTE = 8;

/** Whether your message says a step is done: the words it asked you to say
 *  ("then say "signed in""), or its name with what you did ("submitted
 *  Photos"). Anything less sure leaves it open: ticking it is one click, and
 *  one closed by mistake is lost. `just`: it's in the reply you're answering,
 *  so its cue may be as bare as "done". `only`: and is the one step there, so
 *  a message that opens "done" means it. `cues`: the words that are its alone. */
export function saysDone(step: string, message: string, { just = false, only = false, cues = cuesOf(step) }: { just?: boolean; only?: boolean; cues?: string[] } = {}): boolean {
  if (message.split("\n").filter((l) => l.trim()).length > PASTE) return false;
  const lead = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)/.exec(withoutAside(step));
  const name = lead ? plain(lead[1]) : "";
  const parts = message.split(/(?<=\?)|[.!,;\n]+/).filter((p) => plain(p));
  return parts.some((part, i) => {
    if (part.includes("?") || BUT.test(plain(parts[i + 1] ?? ""))) return false;
    const said = plain(part).replace(OKAY, "");
    if (!said) return false;
    if (cues.includes(said) && (just || !JUST(said))) return true;
    if (only && i === 0 && BARE.test(said)) return true;
    return !!name && name.split(" ").length <= 4 && ` ${said} `.includes(` ${name} `) && sure(plain(part), step);
  });
}

/** What's still open, newest reply's first, in the order each reply asks.
 *  Asked again, only its newest asking counts. A reply that says it's safe to
 *  close has no steps left before it; "Catch me up" starts the list over, as
 *  its reply says again whatever is open. */
export function needsList(entries: Lines): Need[] {
  const given = answersGiven(entries as Parameters<typeof answersGiven>[0]);
  const names = new Map([...quotesOf(entries as Parameters<typeof quotesOf>[0])].map(([quote, n]) => [n, quote]));
  let open: Need[] = [];
  // The reply you're answering.
  let last = -1;
  for (const e of entries) {
    if (e.kind === "claude") {
      last = e.n;
      const card = readCard(e.text);
      if (card.verdict?.tone === "done") open = open.filter((x) => x.ask);
      const of = { entry: e.n, quote: names.get(e.n) ?? replyQuote(e.text), at: e.at ?? 0 };
      const now: Need[] = [
        ...card.asks.map((a) => ({ ...of, id: `${e.n}:${a.n}`, text: a.text, ask: a.options.length ? a : null })),
        ...noteSteps(card).map((text, i) => ({ ...of, id: `${e.n}:s${i + 1}`, text, ask: null })),
      ];
      if (!now.length) continue;
      const again = new Set(now.map((x) => keyOf(x.text)).filter(Boolean));
      open = [...open.filter((x) => !again.has(keyOf(x.text))), ...now];
    } else if (e.kind === "you" && !wroteBefore(e.text)) {
      if (e.text.trim() === CATCH_UP) {
        open = [];
        continue;
      }
      // Quoted or pasted words aren't you saying it's done, and a message about
      // one reply isn't a bare "done" to the last.
      const own = e.text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/^(?:>|About your reply that starts ").*$/gm, "");
      const about = own !== e.text;
      const steps = open.filter((x) => !x.ask);
      const said = (x: Need) => {
        const just = x.entry === last && !about;
        // Words two steps ask for are for the later reply's, and in one reply nobody's.
        const cues = cuesOf(x.text).filter((c) => !steps.some((y) => y !== x && y.entry >= x.entry && cuesOf(y.text).includes(c)));
        return saysDone(x.text, own, { just, only: just && steps.filter((y) => y.entry === last).length === 1, cues });
      };
      open = open.filter((x) => x.ask || !said(x));
    }
  }
  open = open.filter((x) => {
    const said = given[x.entry]?.[Number(x.id.slice(x.id.indexOf(":") + 1))];
    // A step's number with words after it ("2: not done yet") closes it only when they say so,
    // and a question put off ("1: later", "1: what does B do?") is still yours to answer.
    return !said || (x.ask ? putOff(said) : said.includes("?") || !sure(plain(said), x.text));
  });
  return open.map((x, i) => ({ x, i })).sort((a, b) => b.x.entry - a.x.entry || a.i - b.i).map(({ x }) => x);
}

const backLine = (quote: string, n: number) => `About your reply that starts "${quote}": ${n}`;
const answers = (line: string, start: string) => line.startsWith(start) && /^(?: [A-Z]|: .+)$/.test(line.slice(start.length));

/** The box with `said` ("2 B") as the answer to an earlier question, in place
 *  of one already there; given the same again, without it. */
export function withBack(draft: string, x: Need, said: string): string {
  const start = backLine(x.quote, x.ask!.n);
  const line = `About your reply that starts "${x.quote}": ${said}`;
  const lines = draft.trim() ? draft.trimEnd().split("\n") : [];
  const left = lines.filter((l) => !answers(l, start));
  return (lines.includes(line) ? left : [...left, line]).join("\n");
}

/** What the box answers it with so far, as it was put there. */
export function backIn(draft: string, x: Need): string {
  const start = backLine(x.quote, x.ask!.n);
  const line = draft.split("\n").find((l) => answers(l, start));
  return line ? line.slice(start.length).replace(/^:?\s/, "") : "";
}
