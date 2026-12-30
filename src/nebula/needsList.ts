// Everything a thread still needs from you, as one list kept through the
// thread: what each reply asked, question or step, until you answer it by
// its number or tick it off. A later reply that says nothing about it doesn't
// take it off the list, and nor do other words of yours: whether "signed in to
// Payments" closes something is a guess, and one closed by mistake is lost. Pure, tested in tests/needsList.test.mjs; NeedsList.tsx shows it.
import { wroteBefore } from "./heldAsks.ts";
import { askKey } from "./askVersions.ts";
import { answersGiven, quotesOf } from "./openDecisions.ts";
import { emptyNote, onlyWait } from "./needsNote.ts";
import { CATCH_UP, DECLINE, readCard, replyQuote, type Ask, type Card } from "./replycard.ts";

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
export function noteSteps(card: Card): { n: number | null; text: string }[] {
  const note = card.asksNote;
  if (emptyNote(note) || onlyWait(note)) return [];
  const lines = note.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").split("\n");
  const out: { n: number | null; text: string }[] = [];
  let opening = true;
  for (const line of lines) {
    const m = ITEM.exec(line);
    if (m && (m[1] || opening)) out.push({ n: m[1] ? Number(m[1]) : null, text: m[2].trim() });
    else if (line.trim() && !/^\s/.test(line)) opening = false;
  }
  if (out.length || card.asks.length) return out;
  const said = note.trim();
  return said.includes("\n") || /^(#|>|\||\*\*[^*]+\*\*:?$)/.test(said) ? [] : [{ n: null, text: said }];
}

/** What it's called: "**Domain (closes Jan 4):** …" is Domain, however its
 *  aside has changed since. */
const withoutAside = (text: string) => text.replace(/^(\s*(?:\*\*|__)[^*_(]+?)\s*\([^)]*\)/, "$1");
const keyOf = (text: string) => askKey(withoutAside(text));
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// What you say to a step's number closes it only when it's one of these forms.
const DID = "(?:done|did|submitted|sent|signed|finished|completed|approved|ticked|merged|installed|updated|paid|created|added|sorted|handled)";
const NOW = "(?: (?:now|already|today|too))?";
/** Said before any of them, and no part of it. */
const OKAY = /^(?:(?:ok|okay|yes|yep|yeah|cool|alright|and|i ve|i|ive|just|also) )+/;
/** "done", "all done", "did it". */
const BARE = /^(?:(?:its|it s|that s|thats|i m) )?(?:all )?(?:done|did it|did that|finished)(?: (?:it|that|now|all|them|both|everything))?$/;
/** To a step's number: "2: signed in". */
const DID_IT = new RegExp(`^${DID}(?: (?:in|up|off|it|that|them))?${NOW}$`);
const THANKS = /^(?:thanks|thank you|cheers)$/;
/** What follows taking it back: "done, but it says error", "yes, later". */
const BUT = /^(?:and |then )?(?:but|except|though|although|however|only|still|it|says|got|gives|shows|not|no|nope|wait|oops|sorry|almost|hold on|later|maybe|tomorrow|tonight|soon)\b/;

/** A question with no letters to answer it by: "Can I merge it?" One that
 *  asks you to do something ("can you sign in?") is a step all the same. */
const asksIt = (text: string) => /\?(?=[\s*_)"”]|$)/.test(text.replace(/\([^)]*\)/g, "")) && !/\b(?:can|could|will|would|did|have|are) you\b|\bplease\b/i.test(text);
/** A yes or a no to it, by itself. */
const YES_NO = /^(?:yes|yep|yeah|sure|ok|okay|no|nope|go ahead|please do|do it)(?: (?:please|thanks|thank you|go ahead|do it))*$/;
/** A question put off, not answered. */
const PUT_OFF = /^(?:i m |im |i )?(?:later|skip|pass|maybe|wait|hold on|soon|tonight|tomorrow|not (?:sure|yet|now|done|decided)|haven t decided|havent decided|undecided|unsure|tbd|idk|dunno|no idea|don t know|dont know|ask me later|remind me later)(?: (?:yet|now|for now|this|this one|it|about this|about it))*$/;
/** Still thinking, however it goes on. */
const THINKING = /^(?:i m |im |still )*thinking\b|^(?:i |i ll |ill |i m |im )?(?:let me|need to|have to|want to|going to|will|ll)? ?(?<=(?:let me|need to|have to|want to|going to|will|ll) )(?:think|ask|check|look|see|decide|get back)\b/;
const SPLIT = /(?<=\?)|[!,;\n]+|\.(?=\s|$)/;
const ASKS = /^(?:(?:but|and|so) )?(?:which|what|why|how|who|where|when|is|are|does|did|has|have|can|could|should|would|do (?:you|we|i|they))\b/;
/** Any of it does, or asks something back: "sure, let me look first". */
const putOff = (said: string) => said.includes("?") || said.split(SPLIT).map((p) => plain(p).replace(/^(?:(?:h+m+|um+|uh|well|ok|okay|so) )+/, "")).some((p) => PUT_OFF.test(p) || THINKING.test(p) || ASKS.test(p));

/** More lines than this is something pasted, not you saying it. */
const PASTE = 8;

/** Whether an answer to a step's number says it's done: "2: signed in, thanks". */
function answersDone(answer: string): boolean {
  if (answer.includes("?")) return false;
  const [first = "", ...rest] = answer.split(SPLIT).map(plain).filter(Boolean);
  const said = first.replace(OKAY, "").replace(/^(?:is|are) /, "");
  return (BARE.test(said) || DID_IT.test(said)) && rest.every((p) => THANKS.test(p));
}

/** Answers by number, each to the end of its line or the next one: "1: Nova",
 *  "1 A. 2 done". `colon`: written as an answer; "2. add a logo" may be a
 *  list of your own. `lent`: "1 and 2 done" says it once for both. One the
 *  next line takes back isn't there. */
interface Numbered {
  n: number;
  said: string;
  colon: boolean;
  lent: boolean;
}
const NUMBERED = /(?:^|(?<=[,;])|(?<=[.!](?=\s))|(?<=\band)|(?<=^\d{1,3}\s?[A-Za-z]))[ \t]*(\d{1,3})(:(?=\s|[A-Za-z])|[.)](?=\s)|(?=[\s,]|[A-Za-z]\b))[ \t]*(?=\S)/gm;
function byNumber(message: string): Numbered[] {
  const lines = message.split("\n").filter((l) => l.trim());
  if (lines.length > PASTE) return [];
  return lines.flatMap((line, i) => {
    if (BUT.test(plain(lines[i + 1] ?? ""))) return [];
    const at = [...line.matchAll(NUMBERED)];
    const all = at.map((m, k) => ({ n: Number(m[1]), said: line.slice(m.index + m[0].length, at[k + 1]?.index).replace(/(?:^|[\s,;.!]+)(?:and)?\s*$/, ""), colon: m[2] === ":", lent: false }));
    for (let k = all.length - 2; k >= 0; k--) if (!all[k].said) all[k] = { ...all[k], said: all[k + 1].said, lent: true };
    return all;
  });
}

/** Whether an answer to its number closes it: words that don't put a question
 *  off, and for a step only that it's done. Letters are read by `answersGiven`,
 *  as Decisions reads them, and by nothing here: two readers would disagree. */
function closes(x: Need, { said, colon, lent }: Omit<Numbered, "n">): boolean {
  if (lent && (x.ask || asksIt(x.text))) return false;
  if (!x.ask && !asksIt(x.text)) return answersDone(said);
  return (colon || (!x.ask && YES_NO.test(plain(said)))) && !/^[A-Za-z]$/.test(said) && !putOff(said);
}
/** A list a reply without anything for you gives, which a number may mean instead. */
const OWN_LIST = /^\s*(?:\*\*)?\d+[.)]\s/m;

/** What's still open, newest reply's first, in the order each reply asks.
 *  Asked again, only its newest asking counts. A reply that says it's safe to
 *  close has no steps left before it, nor questions without letters, which can
 *  be answered in words nothing here can know; "Catch me up" starts the list
 *  over, as its reply says again whatever is open. */
export function needsList(entries: Lines): Need[] {
  const given = answersGiven(entries as Parameters<typeof answersGiven>[0]);
  const names = new Map([...quotesOf(entries as Parameters<typeof quotesOf>[0])].map(([quote, n]) => [n, quote]));
  let open: Need[] = [];
  // Each one's key and number, worked out once: a long thread goes over them again and again.
  const known = new Map<string, { key: string; n: number | null; shared: boolean }>();
  // The reply a number means: the newest that asked something, until one gives a list of its own.
  let numbered = -1;
  const of = (x: Need) => known.get(x.id)!;
  for (const e of entries) {
    if (e.kind === "claude") {
      const card = readCard(e.text);
      if (card.verdict?.tone === "done") open = open.filter((x) => x.ask);
      const from = { entry: e.n, quote: names.get(e.n) ?? replyQuote(e.text), at: e.at ?? 0 };
      const steps = noteSteps(card);
      const now: Need[] = [
        ...card.asks.map((a) => ({ ...from, id: `${e.n}:${a.n}`, text: a.text, ask: a.options.length ? a : null })),
        ...steps.map(({ text }, i) => ({ ...from, id: `${e.n}:s${i + 1}`, text, ask: null })),
      ];
      if (!now.length) {
        if (OWN_LIST.test(e.text)) numbered = -1;
        continue;
      }
      numbered = e.n;
      const ns = [...card.asks.map((a) => a.n), ...steps.map((x) => x.n)];
      for (const [i, x] of now.entries()) known.set(x.id, { n: ns[i], shared: ns.filter((n) => n !== null && n === ns[i]).length > 1, key: keyOf(x.text) });
      const again = new Set(now.map((x) => of(x).key).filter(Boolean));
      open = [...open.filter((x) => !again.has(of(x).key)), ...now];
    } else if (e.kind === "you" && !wroteBefore(e.text)) {
      if (e.text.trim() === CATCH_UP) {
        open = [];
        continue;
      }
      // Quoted or pasted words aren't your answers.
      const own = e.text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/^(?:>|About your reply that starts ").*$/gm, "");
      const steps = open.filter((x) => !x.ask);
      // Pointed at one reply ("Point at this"), a number means that one's: the
      // newest that starts that way.
      const at = /^About your reply that starts "(.+)"(?: \(.*\))?$/m.exec(e.text);
      const to = at ? ([...entries].reverse().find((y) => y.kind === "claude" && y.n < e.n && replyQuote(y.text) === at[1])?.n ?? -1) : numbered;
      const answered = new Set<string>();
      for (const a of to < 0 ? [] : byNumber(own)) {
        const its = steps.filter((x) => of(x).n === a.n);
        // A number that reply never had is for the one still open that has it.
        const x = [...known].some(([id, k]) => id.startsWith(`${to}:`) && k.n === a.n) ? its.find((x) => x.entry === to) : its.length === 1 ? its[0] : undefined;
        if (x && !of(x).shared && closes(x, a)) answered.add(x.id);
      }
      open = open.filter((x) => !answered.has(x.id));
    }
  }
  open = open.filter((x) => {
    const { n, shared } = of(x);
    const said = n === null ? undefined : given[x.entry]?.[n];
    // Questions with letters, and answers said against an earlier reply. A question put off
    // ("1: later", "1: what does B do?") is still yours to answer.
    if (!said) return true;
    return x.ask && (/^[A-Za-z]$/.test(said) || said === DECLINE) ? false : shared || !closes(x, { said, colon: true, lent: false });
  });
  const order = new Map([...known.keys()].map((id, i) => [id, i]));
  return open.sort((a, b) => b.entry - a.entry || order.get(a.id)! - order.get(b.id)!);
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
