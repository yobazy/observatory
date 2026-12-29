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
/** "The updated app": it says which, not what you did. */
const WHICH = /\b(?:the|a|an|my|your|this|that|these|those|for|of|with|to) $/;
/** What a step is called, when it opens with a name in bold. */
const nameOf = (step: string) => plain(/^\s*(?:\*\*|__)(.+?)(?:\*\*|__)/.exec(withoutAside(step))?.[1] ?? "");
/** Whether these words only say it's done; `step` lends its own. What you did
 *  comes first, its name aside: "send the signed forms" is asking for it. */
function sure(said: string, step: string): boolean {
  if (!DID.test(said) || ASKING.test(said)) return false;
  const name = nameOf(step);
  const rest = (name ? ` ${said} `.replace(` ${name} `, " ") : said).trim();
  const words = rest.split(" ");
  const first = words.findIndex((w) => !PLAIN.has(w));
  if (first < 0 || !DID.test(words[first]) || WHICH.test(`${words.slice(0, first).join(" ")} `)) return false;
  const its = new Set(plain(step).split(" "));
  return words.every((w) => !UNSURE.has(w) && (PLAIN.has(w) || DID.test(w) || its.has(w)));
}
/** A question with no letters to answer it by: "Can I merge it?" */
const asksIt = (text: string) => /\?(?=[\s*_)"”]|$)/.test(text.replace(/\([^)]*\)/g, ""));
/** An answer to one that takes a yes or a no. */
const YES_NO = /^(?:yes|yep|yeah|sure|go ahead|please do|do it|no|nope|don t)\b/;
const TAKES_YES = /(?:^|[.:!]\s+|\*\*\s*)(?:can|could|may|shall|should|is|are|do|does|did|will|would|has|have|ok to|okay to|want me to)\b[^?]*\?/i;
/** What follows taking it back: "done, but it says error". */
const BUT = /^(?:and |then )?(?:but|except|though|although|however|only|still|it|says|got|gives|shows|not|no|nope|wait|oops|sorry|almost|hold on)\b/;
/** A question put off, not answered. */
const PUT_OFF = /^(?:i m |im )?(?:later|skip|pass|not (?:sure|yet|now|done)|unsure|undecided|tbd|idk|dunno|no idea|(?:i )?don t know|ask me later|remind me later)(?: (?:yet|now|for now|this|this one|it|about this|about it))*$/;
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

/** A message's statements, in plain words: not its questions, nor one the
 *  next takes back. `first`: it opens with it. None in something pasted. */
type Said = { words: string; bare: string; first: boolean }[];
function statements(message: string): Said {
  if (message.split("\n").filter((l) => l.trim()).length > PASTE) return [];
  const parts = message.split(/(?<=\?)|[.!,;\n]+/).flatMap((p) => (plain(p) ? [{ words: plain(p), asks: p.includes("?") }] : []));
  return parts.flatMap(({ words, asks }, i) => {
    const bare = words.replace(OKAY, "");
    return asks || !bare || BUT.test(parts[i + 1]?.words ?? "") ? [] : [{ words, bare, first: i === 0 }];
  });
}

/** What a step is known by: its name and the words it asks for, in plain words. */
interface Known {
  name: string;
  cues: string[];
}
const knownBy = (step: string): Known => ({ name: nameOf(step), cues: cuesOf(step) });

/** Whether your message says a step is done: the words it asked you to say
 *  ("then say "signed in""), or its name with what you did ("submitted
 *  Photos"). Anything less sure leaves it open: ticking it is one click, and
 *  one closed by mistake is lost. `just`: it's in the reply you're answering,
 *  so its cue may be as bare as "done". `only`: and is the one step there, so
 *  a message that opens "done" means it. */
export function saysDone(step: string, message: string | Said, { just = false, only = false, by = knownBy(step) }: { just?: boolean; only?: boolean; by?: Known } = {}): boolean {
  const { name, cues } = by;
  const said = typeof message === "string" ? statements(message) : message;
  return said.some(({ words, bare, first }) => {
    if (cues.includes(bare) && (just || !JUST(bare))) return true;
    if (only && first && BARE.test(bare)) return true;
    return !!name && ` ${bare} `.includes(` ${name} `) && name.split(" ").length <= 4 && sure(words, step);
  });
}

/** What's still open, newest reply's first, in the order each reply asks.
 *  Asked again, only its newest asking counts. A reply that says it's safe to
 *  close has no steps left before it, nor questions without letters, which can
 *  be answered in words nothing here can know; "Catch me up" starts the list
 *  over, as its reply says again whatever is open. */
export function needsList(entries: Lines): Need[] {
  const given = answersGiven(entries as Parameters<typeof answersGiven>[0]);
  const names = new Map([...quotesOf(entries as Parameters<typeof quotesOf>[0])].map(([quote, n]) => [n, quote]));
  let open: Need[] = [];
  // The reply you're answering.
  let last = -1;
  // Each one's own words, worked out once: a long thread goes over them again and again.
  const known = new Map<string, Known & { key: string }>();
  const of = (x: Need) => known.get(x.id)!;
  for (const e of entries) {
    if (e.kind === "claude") {
      last = e.n;
      const card = readCard(e.text);
      if (card.verdict?.tone === "done") open = open.filter((x) => x.ask);
      const from = { entry: e.n, quote: names.get(e.n) ?? replyQuote(e.text), at: e.at ?? 0 };
      const now: Need[] = [
        ...card.asks.map((a) => ({ ...from, id: `${e.n}:${a.n}`, text: a.text, ask: a.options.length ? a : null })),
        ...noteSteps(card).map((text, i) => ({ ...from, id: `${e.n}:s${i + 1}`, text, ask: null })),
      ];
      if (!now.length) continue;
      for (const x of now) known.set(x.id, { key: keyOf(x.text), ...(x.ask ? { name: "", cues: [] } : knownBy(x.text)) });
      const again = new Set(now.map((x) => of(x).key).filter(Boolean));
      open = [...open.filter((x) => !again.has(of(x).key)), ...now];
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
      const here = steps.filter((y) => y.entry === last).length;
      const asked = open.filter((y) => y.entry === last).length;
      const parts = statements(own);
      if (!parts.length) continue;
      // Words two steps ask for are for the later reply's, and in one reply nobody's.
      const whose = new Map<string, { entry: number; id: string }>();
      for (const x of steps) for (const c of new Set(of(x).cues)) whose.set(c, whose.has(c) && whose.get(c)!.entry === x.entry ? { entry: x.entry, id: "" } : { entry: x.entry, id: x.id });
      const said = (x: Need) => {
        const just = x.entry === last && !about;
        const only = just && here === 1;
        // "Yes" to the one thing the reply asked, letters or not.
        if (only && asked === 1 && TAKES_YES.test(x.text) && !putOff(own) && YES_NO.test(plain(own))) return true;
        return saysDone(x.text, parts, { just, only, by: { name: of(x).name, cues: of(x).cues.filter((c) => whose.get(c)!.id === x.id) } });
      };
      open = open.filter((x) => x.ask || !said(x));
    }
  }
  open = open.filter((x) => {
    const said = given[x.entry]?.[Number(x.id.slice(x.id.indexOf(":") + 1))];
    // A question put off ("1: later", "1: what does B do?") is still yours to
    // answer, and a step's number with words after it ("2: not done yet")
    // closes it only when they say so.
    return !said || (x.ask || asksIt(x.text) ? putOff(said) : said.includes("?") || !sure(plain(said), x.text));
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
