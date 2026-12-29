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
/** Said of something not done yet, or not for sure. */
const NOT_YET = /\b(?:not|never|no|cannot|haven t|hasn t|didn t|don t|can t|couldn t|isn t|won t|wasn t|havent|hasnt|didnt|dont|cant|couldnt|isnt|wont|wasnt|if|once|when|after|until|before|will|ll|going to|need|needs|should|let|lets|you|yet|almost|nearly|half|partly|later|soon|tonight|tomorrow|next|gets?|getting|be|being|wrong|wrongly|badly|failed|broken|fix|redo|again)\b/;
/** Words that say it's done, and none that say it isn't quite. */
const sure = (said: string) => DID.test(said) && !NOT_YET.test(said.replace(/\bthank you\b/g, ""));
const OKAY = /^(?:(?:ok|okay|yes|yep|yeah|cool|alright|and|i|i ve|ive|just|also) )+/;
const BARE = /^(?:(?:its|it s|that s|thats|i m) )?(?:all )?(?:done|did it|did that|finished)(?: (?:it|that|now|all|them|both|everything))?$/;

/** Whether your message says a step is done: the words it asked you to say
 *  ("then say "signed in""), or its name with what you did ("submitted
 *  Photos"). Anything less sure leaves it open: ticking it is one click, and
 *  one closed by mistake is lost. `only`: a bare "done" can only mean this. */
export function saysDone(step: string, message: string, only = false): boolean {
  const cues = [...step.matchAll(/\b(?:say|tell me|reply|type)\s+(?:me\s+)?["“]([^"”\n]+)["”]/gi)].map((m) => plain(m[1]));
  const lead = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)/.exec(withoutAside(step));
  const name = lead ? plain(lead[1]) : "";
  return message.split(/(?<=\?)|[.!,;\n]+/).some((part) => {
    if (part.includes("?")) return false;
    const said = plain(part).replace(OKAY, "");
    if (!said) return false;
    if (cues.includes(said)) return true;
    if (only && BARE.test(said)) return true;
    return !!name && name.split(" ").length <= 4 && ` ${said} `.includes(` ${name} `) && sure(plain(part));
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
  for (const e of entries) {
    if (e.kind === "claude") {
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
      // Quoted words aren't you saying it's done.
      const own = e.text.replace(/^(?:>|About your reply that starts ").*$/gm, "");
      const last = open.at(-1)?.entry;
      const steps = open.filter((x) => !x.ask && x.entry === last);
      open = open.filter((x) => x.ask || !saysDone(x.text, own, steps.length === 1 && x === steps[0]));
    }
  }
  open = open.filter((x) => {
    const said = given[x.entry]?.[Number(x.id.slice(x.id.indexOf(":") + 1))];
    // A step's number with words after it ("2: not done yet") closes it only when they say so.
    return !said || (!x.ask && (said.includes("?") || !sure(plain(said))));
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
