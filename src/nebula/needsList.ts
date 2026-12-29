// Everything a thread still needs from you, as one list kept through the
// thread: what each reply asked, question or step, until you answer it, do it
// or tick it off. A later reply that says nothing about it doesn't take it off
// the list. Pure, tested in tests/needsList.test.mjs; NeedsList.tsx shows it.
import { wroteBefore } from "./heldAsks.ts";
import { askKey } from "./askVersions.ts";
import { answersGiven, quotesOf } from "./openDecisions.ts";
import { emptyNote, onlyWait } from "./needsNote.ts";
import { CATCH_UP, DECLINE, offersPick, readCard, replyQuote, type Ask, type Card } from "./replycard.ts";
import { TAKEN_BACK } from "./replyWords.ts";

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

/** What a step is called, when it opens with a name in bold. */
const nameOf = (step: string) => plain(/^\s*(?:\*\*|__)(.+?)(?:\*\*|__)/.exec(withoutAside(step))?.[1] ?? "");

// What you say closes something only when the whole statement is one of these
// forms. Nothing is made of words around them: whatever else you may mean by
// "I signed in but …", ticking it off is one click, and one closed by mistake
// is lost.
const DID = "(?:done|did|submitted|sent|signed|finished|completed|approved|ticked|merged|installed|updated|paid|created|added|sorted|handled)";
const NOW = "(?: (?:now|already|today|too))?";
/** Said before any of them, and no part of it. */
const OKAY = /^(?:(?:ok|okay|yes|yep|yeah|cool|alright|and|i ve|i|ive|just|also) )+/;
/** "done", "all done", "did it". */
const BARE = /^(?:(?:its|it s|that s|thats|i m) )?(?:all )?(?:done|did it|did that|finished)(?: (?:it|that|now|all|them|both|everything))?$/;
/** To a step's number: "2: signed in". */
const DID_IT = new RegExp(`^${DID}(?: (?:in|up|off|it|that|them))?${NOW}$`);
/** With its name: "submitted Photos", "signed in to Payments", "Photos is sent". */
const didNamed = (said: string, name: string) =>
  !!name && said.includes(name) && new RegExp(`^(?:${DID}(?: (?:in|up|off)(?: (?:to|for))?| with)?(?: (?:the|my))? ${name}|${name}(?: (?:is|are|s))? ${DID}(?: (?:in|up|off))?)${NOW}$`).test(said);
const THANKS = /^(?:thanks|thank you|cheers)$/;
/** What follows taking it back: "done, but it says error", "yes, later". */
const BUT = /^(?:and |then )?(?:but|except|though|although|however|only|still|it|says|got|gives|shows|not|no|nope|wait|oops|sorry|almost|hold on|later|maybe|tomorrow|tonight|soon)\b/;

/** A question with no letters to answer it by: "Can I merge it?" One that
 *  asks you to do something ("can you sign in?") is a step all the same. */
const asksIt = (text: string) => /\?(?=[\s*_)"”]|$)/.test(text.replace(/\([^)]*\)/g, "")) && !/\b(?:can|could|will|would|did|have|are) you\b|\bplease\b/i.test(text);
/** A yes or a no to it, by itself. */
const YES_NO = /^(?:yes|yep|yeah|sure|ok|okay|no|nope|go ahead|please do|do it)(?: (?:please|thanks|thank you|go ahead|do it))*$/;
const TAKES_YES = /(?:^|[.:!]\s+|\*\*\s*)(?:can|could|may|shall|should|is|are|do|does|did|will|would|has|have|ok to|okay to|want me to)\b[^?]*\?/i;

/** A question put off, not answered. */
const PUT_OFF = /^(?:i m |im |i )?(?:later|skip|pass|maybe|wait|hold on|soon|tonight|tomorrow|not (?:sure|yet|now|done|decided)|haven t decided|havent decided|undecided|unsure|tbd|idk|dunno|no idea|don t know|dont know|ask me later|remind me later)(?: (?:yet|now|for now|this|this one|it|about this|about it))*$/;
/** Still thinking, however it goes on. */
const THINKING = /^(?:i m |im |still )*thinking\b|^(?:i |i ll |ill |i m |im )?(?:let me|need to|have to|want to|going to|will|ll)? ?(?<=(?:let me|need to|have to|want to|going to|will|ll) )(?:think|ask|check|look|see|decide|get back)\b/;
const SPLIT = /(?<=\?)|[!,;\n]+|\.(?=\s|$)/;
const ASKS = /^(?:(?:but|and|so) )?(?:which|what|why|how|who|where|when)\b/;
/** Any of it does, or asks something back: "sure, let me look first". */
const putOff = (said: string) => said.includes("?") || said.split(SPLIT).map((p) => plain(p).replace(/^(?:(?:h+m+|um+|uh|well|ok|okay|so) )+/, "")).some((p) => PUT_OFF.test(p) || THINKING.test(p) || ASKS.test(p));

/** Words that are only about whatever was just asked. */
const JUST = (said: string) => BARE.test(said) || /^(?:ok|okay|yes|yep|ready|go|next|continue)$/.test(said);
/** The words a step asks you to say once it's done. */
const cuesOf = (step: string) => [...step.matchAll(/\b(?:say|tell me|reply|type)\s+(?:me\s+)?["“]([^"”\n]+)["”]/gi)].map((m) => plain(m[1]));
/** More lines than this is something pasted, not you saying it. */
const PASTE = 8;

/** A message's statements, in plain words: not its questions, nor one the
 *  next takes back, then the whole of it, as a name or the words a step asks
 *  for may have a comma in them. `first`: it opens with it. None in something
 *  pasted. */
type Said = { words: string; bare: string; first: boolean }[];
function statements(message: string): Said {
  if (message.split("\n").filter((l) => l.trim()).length > PASTE) return [];
  const parts = message.split(SPLIT).flatMap((p) => (plain(p) ? [{ words: plain(p), asks: p.includes("?") }] : []));
  const whole = parts.length > 1 && !message.includes("?") ? [{ words: plain(message), bare: plain(message).replace(OKAY, ""), first: false }] : [];
  const each = parts.flatMap(({ words, asks }, i) => {
    const bare = words.replace(OKAY, "");
    return asks || !bare || BUT.test(parts[i + 1]?.words ?? "") ? [] : [{ words, bare, first: i === 0 }];
  });
  return [...each, ...whole];
}

/** What a step is known by: its name and the words it asks for, in plain words. */
interface Known {
  name: string;
  cues: string[];
}
const knownBy = (step: string): Known => ({ name: nameOf(step), cues: cuesOf(step) });

/** Whether your message says a step is done: the words it asked you to say
 *  ("then say "signed in""), or its name with what you did ("submitted
 *  Photos"). `just`: it's in the reply you're answering,
 *  so its cue may be as bare as "done". `only`: and is the one step there, so
 *  a message that opens "done" means it. */
export function saysDone(step: string, message: string | Said, { just = false, only = false, by = knownBy(step) }: { just?: boolean; only?: boolean; by?: Known } = {}): boolean {
  const { name, cues } = by;
  const said = typeof message === "string" ? statements(message) : message;
  return said.some(({ words, bare, first }) => {
    if (cues.some((c) => (c === words || c === bare) && (just || !JUST(c)))) return true;
    if (only && first && BARE.test(bare)) return true;
    return didNamed(bare, name);
  });
}

/** Whether an answer to a step's number says it's done: "2: signed in, thanks". */
function answersDone(step: string, answer: string): boolean {
  if (answer.includes("?")) return false;
  const cues = cuesOf(step);
  if (cues.includes(plain(answer))) return true;
  const [first = "", ...rest] = answer.split(SPLIT).map(plain).filter(Boolean);
  const said = first.replace(OKAY, "").replace(/^(?:is|are) /, "");
  return (BARE.test(said) || DID_IT.test(said) || didNamed(said, nameOf(step)) || cues.includes(first) || cues.includes(said)) && rest.every((p) => THANKS.test(p));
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

/** Whether an answer to its number closes it: a letter it offers, words that
 *  don't put a question off, and for a step only that it's done. */
function closes(x: Need, { said, colon, lent }: Omit<Numbered, "n">): boolean {
  if (lent && (x.ask || asksIt(x.text))) return false;
  if (x.ask && /^[A-Za-z]$/.test(said)) return offersPick(x.ask, said.toUpperCase());
  if (!x.ask && !asksIt(x.text)) return answersDone(x.text, said);
  return (colon || (!x.ask && YES_NO.test(plain(said)))) && !/^[A-Za-z]$/.test(said) && !putOff(said);
}
/** A list a reply without anything for you gives, which a number may mean instead. */
const OWN_LIST = /^\s*(?:\*\*)?\d+[.)]\s/m;

/** "Scratch that", and not "never mind the header, look at the footer". */
const takesBack = (own: string) => TAKEN_BACK.test(own.trim()) && !/^\s*\w/.test(own.trim().replace(TAKEN_BACK, ""));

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
  const known = new Map<string, Known & { key: string; n: number | null; shared: boolean }>();
  // The reply a number means: the newest that asked something, until one gives a list of its own.
  let numbered = -1;
  // What your last message closed, for "wait, scratch that"; whether a reply
  // has asked anything since; and each letter given, and taken back.
  let closed: Need[] = [];
  let asksSince = false;
  const letters = new Map<string, string>();
  const takenBack = new Map<string, string>();
  const of = (x: Need) => known.get(x.id)!;
  for (const e of entries) {
    if (e.kind === "claude") {
      last = e.n;
      asksSince ||= e.text.includes("?");
      const card = readCard(e.text);
      if (card.verdict?.tone === "done") open = open.filter((x) => x.ask);
      const from = { entry: e.n, quote: names.get(e.n) ?? replyQuote(e.text), at: e.at ?? 0 };
      const now: Need[] = [
        ...card.asks.map((a) => ({ ...from, id: `${e.n}:${a.n}`, text: a.text, ask: a.options.length ? a : null })),
        ...noteSteps(card).map(({ text }, i) => ({ ...from, id: `${e.n}:s${i + 1}`, text, ask: null })),
      ];
      if (!now.length) {
        if (OWN_LIST.test(e.text)) numbered = -1;
        continue;
      }
      numbered = e.n;
      const ns = [...card.asks.map((a) => a.n), ...noteSteps(card).map((x) => x.n)];
      for (const [i, x] of now.entries()) known.set(x.id, { n: ns[i], shared: ns.filter((n) => n !== null && n === ns[i]).length > 1, key: keyOf(x.text), ...(x.ask ? { name: "", cues: [] } : knownBy(x.text)) });
      const again = new Set(now.map((x) => of(x).key).filter(Boolean));
      open = [...open.filter((x) => !again.has(of(x).key)), ...now];
    } else if (e.kind === "you" && !wroteBefore(e.text)) {
      if (e.text.trim() === CATCH_UP) {
        open = closed = [];
        continue;
      }
      // Quoted or pasted words aren't you saying it's done, and a message about
      // one reply isn't a bare "done" to the last.
      const own = e.text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/^(?:>|About your reply that starts ").*$/gm, "");
      const about = own !== e.text;
      const steps = open.filter((x) => !x.ask);
      const here = steps.filter((y) => y.entry === last).length;
      const asked = open.filter((y) => y.entry === last).length;
      const before = open;
      const back = !asksSince && takesBack(own) && !byNumber(own).length;
      asksSince = false;
      if (back) {
        for (const x of closed) if (letters.has(x.id)) takenBack.set(x.id, letters.get(x.id)!);
        // Not one asked again since.
        open = [...open, ...closed.filter((x) => !open.some((y) => of(y).key && of(y).key === of(x).key))];
        closed = [];
        continue;
      }
      // Pointed at one reply ("Point at this"), a number means that one's: the
      // newest that starts that way.
      const at = /^About your reply that starts "(.+)"(?: \(.*\))?$/m.exec(e.text);
      const to = at ? ([...entries].reverse().find((y) => y.kind === "claude" && y.n < e.n && replyQuote(y.text) === at[1])?.n ?? -1) : numbered;
      const answered = new Set<string>();
      for (const a of to < 0 ? [] : byNumber(own)) {
        const its = open.filter((x) => of(x).n === a.n);
        // A number that reply never had is for the one still open that has it.
        const x = [...known].some(([id, k]) => id.startsWith(`${to}:`) && k.n === a.n) ? its.find((x) => x.entry === to) : its.length === 1 ? its[0] : undefined;
        if (x && (!of(x).shared || (x.ask && /^[A-Za-z]$/.test(a.said))) && closes(x, a)) {
          answered.add(x.id);
          if (x.ask) letters.set(x.id, a.said.toUpperCase());
        }
      }
      open = open.filter((x) => !answered.has(x.id));
      const parts = statements(own);
      closed = before.filter((x) => !open.includes(x));
      if (!parts.length) continue;
      // Words two steps ask for are for the later reply's, and in one reply nobody's.
      const whose = new Map<string, { entry: number; id: string }>();
      for (const x of steps) for (const c of new Set(of(x).cues)) whose.set(c, whose.has(c) && whose.get(c)!.entry === x.entry ? { entry: x.entry, id: "" } : { entry: x.entry, id: x.id });
      const said = (x: Need) => {
        const just = x.entry === last && !about;
        const only = just && here === 1;
        // "Yes" by itself to the one thing the reply asked, letters or not.
        if (only && asked === 1 && asksIt(x.text) && TAKES_YES.test(x.text) && parts[0].first && YES_NO.test(parts[0].words) && !putOff(own)) return true;
        return saysDone(x.text, parts, { just, only, by: { name: of(x).name, cues: of(x).cues.filter((c) => whose.get(c)!.id === x.id) } });
      };
      open = open.filter((x) => x.ask || !said(x));
      closed = before.filter((x) => !open.includes(x));
    }
  }
  open = open.filter((x) => {
    const { n, shared } = of(x);
    const said = n === null ? undefined : given[x.entry]?.[n];
    // Letters, and answers said against an earlier reply. A question put off
    // ("1: later", "1: what does B do?") is still yours to answer.
    if (!said || takenBack.get(x.id) === said.toUpperCase()) return true;
    return x.ask && (/^[A-Za-z]$/.test(said) || said === DECLINE) ? false : shared || !closes(x, { said, colon: true, lent: false });
  });
  // One taken back is in its own place again, not last.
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
