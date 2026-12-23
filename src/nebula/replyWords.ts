// Answers given in a decision's own words, not its letters: "resend tonight,
// and open a PR", "go ahead", "yes, merge it". Only when nothing else could
// be meant: the words are one option's label, whole, or agree to the one
// yes or no there is.
import type { Ask } from "./replycard.ts";
import { ENDS_MARKED, MARKED } from "./replyPicks.ts";

/** Whether plain words may be an answer; "own": only with words of the decision's, as other things were said since. */
export type Words = boolean | "own";

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? [];
const FILLER = new Set(["please", "thanks", "thank", "you", "go", "ahead", "do", "it", "that", "the", "a", "an", "to", "yes", "no", "lets", "let's", "let’s", "ok", "okay", "then", "with", "just", "them", "this", "those"]);
/** A label's words as said: "Open a PR" is "open PR" too. */
const core = (text: string) => wordsOf(text).filter((w) => !FILLER.has(w)).join(" ");
const YES = /^\W*yes\b/i;
const NO = /^\W*no\b/i;
const AGREES = /^\s*(?:yes|yeah|yep|sure|go ahead|go for it|do it|please do|sounds good|looks good|definitely|absolutely|of course)\b/i;
const REFUSES = /^\s*(?:no|nope|don['’]?t|do not)\b/i;
const DONT = /\b(?:don['’]?t|do not|not|never)\b/i;
const PAUSE = /^\s*(?:(?:oh|no|please|just|ok|okay|actually)\s+)*(?:wait|stop|hold(?: on| off)?|hang on|cancel|not yet|never ?mind)(?: a (?:sec|second|minute|moment|bit))?[\s.!]*$/i;
const BOTH = /\s*\b(?:(?:with|to|for)\s+)?(?:both|all)(?: of them)?\b\s*/i;

const NUMBERS = [["1", "one", "first"], ["2", "two", "second"], ["3", "three", "third"], ["4", "four", "fourth"], ["5", "five", "fifth"], ["6", "six", "sixth"]];
const NUMBERED = /^\s*(?:the\s+|number\s+|for\s+)?([1-6]|one|two|three|four|five|six|first|second|third|fourth|fifth|sixth)(?:\s+one)?\s*[:,.)]?\s+(?:is\s+)?(?=\S)/i;
const LEADS_IN = /^\s*(?:(?:ok|okay|sure|yes|yeah|just|i think|i'd|i’d|let'?s|(?:i'?ll )?go with|go for|use|pick|choose)\b[\s,]*)+/i;
/** "Ship it Monday", "today is fine": what's said around the option named. */
const AROUND = /^\s*(?:(?:let'?s\s+)?(?:do|make|ship|send|merge|run)\s+(?:it|them|that)\s+)|\s+(?:is|sounds|looks|works)(?:\s+(?:fine|good|great|ok|okay|best|perfect))?(?:\s+(?:for|by|to) me)?[\s.!]*$/gi;


/** Its options as you'd say them: "Today (recommended)" is "today". */
const saidAs = (a: Ask): Ask => ({ ...a, options: a.options.map((o) => ({ ...o, label: o.label.replace(MARKED, "").replace(ENDS_MARKED, "").trim() || o.label })) });

/** "A, not B" is A, and "1 A I guess" is 1 A. */
export const plainly = (text: string) =>
  text
    .replace(/\b([a-z]),?\s+(?:not|rather than|instead of)\s+[a-z](?=\s*(?:$|[.!,;]))/gi, "$1")
    .replace(/\b(\d)(\s*[a-z]),?\s+(?:not|rather than|instead of)\s+\1\s*[a-z](?![\w'’])/gi, "$1$2")
    .replace(/(\b(?:\d|one|two|three|four|five|six)\s*[a-z])\s+(?:i guess|i think|obviously|definitely|for sure)(?=\s*(?:$|[.!,;]))/gi, "$1");

/** What a question asks to do ("Can I merge it?": merge), as a yes agrees to
 *  that and a "don't" refuses that, whatever else the question names. */
const ASKING = /^\W*(?:(?:do you want|would you like|want|ok|okay|is it ok|ready|happy)\s+(?:for\s+)?(?:me\s+)?to\s+|(?:can|could|should|shall|may|will|do)\s+(?:i|we|it|they)\s+|let\s+\S+\s+)?/i;
const asksTo = (a: Ask) => wordsOf(a.text.replace(ASKING, "")).find((w) => !FILLER.has(w)) ?? "";

/** "Yes, but only the EU": a yes, and what to mind with it. */
const LIMITED = /^(\s*(?:yes|yeah|yep|sure)(?:\s+please)?)(?:\s*,)?\s+((?:but\s+)?(?:only|just|today|tonight|tomorrow|after|once|when|with|for|on|by|before)\b[\s\S]*)$/i;
export function limited(asks: readonly Ask[], text: string, words: Words): { picks: Record<number, string>; rest: string } | null {
  const choices = asks.map(saidAs);
  const m = LIMITED.exec(text);
  if (!m || words !== true || choices.length !== 1 || DONT.test(m[2]) || /\b(?:no|wait|hold|stop|cancel|instead|or|if|unless|until|ask|asking|check|first|kidding|joking|curious)\b|\?/i.test(m[2])) return null;
  const yn = yesNo(choices[0]);
  if (!yn) return null;
  const its = new Set(wordsOf(yn.yes.label));
  const others = new Set(choices[0].options.filter((o) => o !== yn.yes).flatMap((o) => wordsOf(`${o.label} ${o.detail ?? ""}`)).filter((w) => !FILLER.has(w) && !its.has(w)));
  // A word of another option's, or of what else the question names, may mean that one.
  const alt = new Set(wordsOf(/\bor\b([\s\S]*)/i.exec(choices[0].text)?.[1] ?? ""));
  return wordsOf(m[2]).some((w) => others.has(w) || (alt.has(w) && !FILLER.has(w))) ? null : { picks: { [choices[0].n]: yn.yes.letter }, rest: m[2].trim() };
}

const BARE = new Set(["yeah", "yep", "nope", "sure", "don't", "don’t", "dont", "not", "definitely", "absolutely", "of", "course", "sounds", "looks", "good", "for"]);

/** Whether `rest`, said after picking `letter`, has another option's own words: "A, but keep them". */
export function speaksFor(a: Ask, letter: string, rest: string): boolean {
  const own = new Set(wordsOf(`${a.options.find((o) => o.letter === letter)?.label ?? ""}`));
  const said = new Set(wordsOf(rest));
  return a.options.some((o) => {
    const its = wordsOf(o.label).filter((w) => !FILLER.has(w) && !own.has(w));
    return o.letter !== letter && its.length > 0 && its.every((w) => said.has(w));
  });
}

/** Whether what's said straight after a pick is another option's own words, whole: "1 A, but keep them". */
export function saysOther(a: Ask, letter: string, rest: string): boolean {
  const plain = (text: string) => wordsOf(text.replace(/^\W*(?:yes|no)\b/i, "")).join(" ");
  const said = plain(rest.split(/[.;!\n]/)[0].replace(/^[\s,]*(?:(?:but|and|just|actually)\b[\s,]*)+/i, ""));
  return !!said && saidAs(a).options.some((o) => o.letter !== letter && plain(o.label) === said) && !saidAs(a).options.some((o) => o.letter === letter && plain(o.label) === said);
}

/** Taking the last answer back, with no other in its place. */
export const TAKEN_BACK = /^\W*(?:(?:oh|no|wait|actually|hmm|sorry)[\s,.]+)*(?:on second thoughts?|i(?:['’]ve)? changed my mind|scratch that|never ?mind|undo that|forget (?:it|that))\b(?![^.!\n]*\?)/i;

/** "Wait, no" straight after answering: that decision the other way. */
export function turnedRound(asked: Ask, text: string): string | null {
  const a = saidAs(asked);
  // "Not A, B".
  const swap = /^\W*(?:(?:oh|sorry|wait|actually|no)[\s,.]+)*not\s+([a-z])[\s,]+(?:but\s+)?([a-z])[\s.!]*$/i.exec(text)?.[2].toUpperCase();
  if (swap) return a.options.some((o) => o.letter === swap) ? swap : null;
  const lead = /^\W*(?:(?:oh|sorry|wait|actually|hmm|no|oops|correction|i mean[t]?|scratch that|on second thoughts?|i(?:['’]ve)? changed my mind)\b[\s,.]*|(?:change|switch|make)\s+(?:it|that)\s+(?:to\s+)?)+/i.exec(text)?.[0] ?? "";
  const past = text.replace(/^\W*(?:(?:oh|sorry|wait|actually|hmm|no|oops|correction|i mean[t]?|scratch that|on second thoughts?|i(?:['’]ve)? changed my mind)[\s,.]+)+(?=\S)/i, "");
  // "Oh no" is dismay, not a correction.
  const m = /\b(?:wait|actually|sorry|oops|correction|i mean[t]?|scratch that|second thoughts?|changed my mind)\b/i.test(lead) && past !== text && /^(yes|yeah|yep|no|nope)[\s.!]*$/i.exec(past);
  const yn = m && yesNo(a, /^n/i.test(m[1]) ? "no" : "yes");
  if (yn) return (/^n/i.test(m[1]) ? yn.no : yn.yes).letter;
  // "Actually B"; "no, keep them": another option's own words, never a bare yes or no, which may be about what was said since.
  const letter = lead && /^(?:option\s+)?([a-z])[\s.!]*$/i.exec(text.slice(lead.length))?.[1].toUpperCase();
  if (letter) return a.options.some((o) => o.letter === letter) ? letter : null;
  if (!wordsOf(text).some((w) => !FILLER.has(w) && !BARE.has(w))) return null;
  return (answerInWords([a], text, true) ?? answerInWords([a], text.slice(lead.length), true))?.[a.n] ?? null;
}

const NONE = { letter: "", label: "", detail: "" };
/** The one yes a decision offers, and its one no: there may be none ("A Yes · B Wait") unless you `need` it. */
function yesNo(a: Ask, need: "yes" | "no" = "yes") {
  const yes = a.options.filter((o) => YES.test(o.label));
  const no = a.options.filter((o) => NO.test(o.label));
  return yes.length === 1 && no.length < 2 && (no.length || need === "yes") ? { yes: yes[0], no: no[0] ?? NONE } : null;
}

/** "Merge it", to "Merge #538?": what it asks to do, told to it, and in no other option. */
function ordered(a: Ask, text: string): boolean {
  const yn = yesNo(a);
  const its = wordsOf(text.replace(/\s+(?:right\s+)?now[\s.!]*$/i, "")).filter((w) => !FILLER.has(w));
  if (!yn || !its.length || its[0] !== asksTo(a) || DONT.test(yn.yes.label) || REFUSES.test(text)) return false;
  const others = new Set(a.options.filter((o) => o !== yn.yes).flatMap((o) => wordsOf(o.label)));
  const asked = new Set(wordsOf(a.text.split(/[,;]?\s+or\s+/i)[0]));
  return its.every((w) => asked.has(w) && !others.has(w));
}

/** "Yes, today", with a yes or no and a day to answer: one for each. Null when
 *  its first word has no one place to go, undefined when it isn't that. */
function twoParts(choices: readonly Ask[], text: string): Record<number, string> | null | undefined {
  const m = /^\s*(?:(yes|yeah|yep|sure|no|nope)[\s,.]+(?:and\s+)?|([a-z])\s*,\s*(?:and\s+)?)(\S[\s\S]*)$/i.exec(text);
  if (!m) return undefined;
  const yesNos = choices.filter((a) => yesNo(a, m[1] && /^n/i.test(m[1]) ? "no" : "yes"));
  if (m[1] && !yesNos.length) return undefined;
  const rest = answerInWords(m[1] ? choices.filter((a) => !yesNos.includes(a)) : choices, m[3], true);
  if (!rest) return undefined;
  const open = (m[1] ? yesNos : choices).filter((a) => !rest[a.n]);
  if (m[2] && choices.length === 1) return rest[choices[0].n] === m[2].toUpperCase() ? rest : null;
  if (open.length !== 1) return null;
  const letter = m[1] ? (/^n/i.test(m[1]) ? yesNo(open[0])!.no : yesNo(open[0])!.yes).letter : m[2].toUpperCase();
  return open[0].options.some((o) => o.letter === letter) ? { ...rest, [open[0].n]: letter } : null;
}

export function answerInWords(asked: readonly Ask[], raw: string, words: Words): Record<number, string> | null {
  const choices = asked.map(saidAs);
  // "No, don't merge it" is one no; "yes to 1, no to 2" and "1 yes 2 no" are "1 yes, 2 no".
  const text = raw
    .replace(/^\s*(?:(?:ok|okay|uh|um|well|so|alright)[\s,.]+)+(?=\S)/i, "")
    .replace(/^\s*i think\s+(?=(?:yes|yeah|no)\b)/i, "")
    .replace(/^\s*(?:(?:yes|yeah|yep|sure)[\s,.]+)?go ahead and\s+/i, "yes, ")
    .replace(/[\s,]+please[\s.!]*$/i, "")
    .replace(/^\s*(?:no|nope)[\s,.]+(?=(?:don['’]?t|do not)\b)/i, "")
    .replace(/\b(yes|yeah|yep|no|nope)\s+(?:to|for|on)\s+(\d)\b/gi, "$2 $1")
    .replace(/(\b\d\s+(?:yes|yeah|yep|no|nope))\s+(?=\d\s+(?:yes|yeah|yep|no|nope)\b)/gi, "$1, ");
  if (!words || !choices.length || text.includes("?") || text.length > 200) return null;
  // An option's own name is that option, however it sounds: "not yet", "don't merge". "Wait" may still only mean hold on.
  const name = wordsOf(raw).join(" ");
  const named = choices.flatMap((a) => a.options.filter((o) => wordsOf(o.label).join(" ") === name).map((o) => ({ [a.n]: o.letter })));
  if (words === true && named.length === 1 && !/^(?:yes|no|wait|stop|hold(?: on| off)?|hang on|cancel|never ?mind)$/.test(name)) return named[0];
  // "No, please do" and "don't just delete them" ask for it, one way or another.
  if (/^\s*(?:no|nope)\b.*\bdo\b/i.test(text) || /^\s*(?:no|nope)[\s,]+[a-z][\s.!]*$/i.test(text) || /^\s*(?:don['’]?t|do not)\s+just\b/i.test(text)) return null;
  // "Yeah, no" and "no, do it" say both; "wait" may only mean hold on.
  const agree = AGREES.test(text);
  if ((agree && /\b(?:no|nope)\b/i.test(text)) || (REFUSES.test(text) && /\b(?:yes|yeah|yep|sure|go ahead|go for it|do it)\b/i.test(text))) return null;
  if (text.split(/[.,;\n]+|\s+and\s+/i).some((x) => PAUSE.test(x))) return null;
  // "Don't send them" says no to sending, never yes to a "No, send them".
  const dont = !agree && /^\s*(?:don['’]?t|do not)\b/i.test(text);
  if (!dont && DONT.test(text)) return null;
  if (words === true && choices.length === 1 && ordered(choices[0], text)) return { [choices[0].n]: yesNo(choices[0])!.yes.letter };
  if (words === true && (agree || REFUSES.test(text))) {
    const all = BOTH.test(text);
    const asks = choices.map((a) => ({ a, yn: yesNo(a, agree ? "yes" : "no") }));
    if ((all ? choices.length > 1 : choices.length === 1) && asks.every((x) => x.yn)) {
      const said = wordsOf(all ? text.replace(BOTH, " ") : text).filter((w) => !["yeah", "yep", "sure", "nope", "for", "sounds", "looks", "good", "definitely", "absolutely", "of", "course", "don't", "don’t", "dont", ...(dont ? ["not"] : [])].includes(w));
      const own = new Set(asks.flatMap(({ yn }) => wordsOf(`${(agree || dont ? yn!.yes : yn!.no).label} ${(agree || dont ? yn!.yes : yn!.no).detail ?? ""}`)));
      const refused = new Set(dont ? asks.flatMap(({ yn }) => wordsOf(yn!.no.label).filter((w) => !own.has(w))) : []);
      const its = said.filter((w) => !FILLER.has(w));
      // Past the option's own words, only what the question asks to do, then the rest of it: "yes, merge the PR".
      const asked = asks.every(({ a, yn }) => {
        if (!(agree || dont) || (dont && DONT.test(yn!.yes.label))) return false;
        const other = new Set(wordsOf(yn!.no.label).filter((w) => !own.has(w)));
        const whole = new Set(wordsOf(a.text.split(/[,;]?\s+or\s+/i)[0]));
        return its[0] === asksTo(a) && its.every((w) => whole.has(w) && !other.has(w));
      });
      // "Yes, send them" isn't a "Yes, don't send them".
      const against = its.length > 0 && asks.some(({ yn }) => DONT.test((agree || dont ? yn!.yes : yn!.no).label));
      if ((!dont && !against && its.every((w) => own.has(w))) || (dont && !its.length) || (dont && its.every((w) => own.has(w) && !refused.has(w)) && asks.every(({ yn }) => !DONT.test(yn!.yes.label))) || asked) return Object.fromEntries(asks.map(({ a, yn }) => [a.n, (agree ? yn!.yes : yn!.no).letter]));
    }
  }
  if (dont) return null;
  const both = words === true ? twoParts(choices, text) : undefined;
  if (both !== undefined) return both;
  const labels = choices.flatMap((a) => a.options.map((o) => ({ n: a.n, letter: o.letter, core: core(o.label), all: wordsOf(o.label).join(" ") })));
  // "Go with you and David": what opens it and thanks aside, the label word for word.
  const bare = (part: string) => wordsOf(part.replace(LEADS_IN, "").replace(/[\s,]*\b(?:please|thanks|thank you)[\s.!]*$/i, "")).join(" ");
  const fits = (part: string, among: typeof labels) => {
    const loose = bare(part.replace(AROUND, ""));
    const now = among.filter((x) => x.all && x.all === bare(part));
    const exact = now.length ? now : among.filter((x) => x.all && x.all === loose);
    // "Yes, keep it" is no "No, keep it": it says both.
    const said = AGREES.test(part) ? "no" : REFUSES.test(part) ? "yes" : null;
    return exact.length ? exact : among.filter((x) => x.core && x.core === core(part) && !(said && x.all.startsWith(said)));
  };
  // "1 tonight, 2 yes": its number says which decision.
  const part = (text: string) => {
    const m = NUMBERED.exec(text);
    const n = m ? NUMBERS.findIndex((words) => words.includes(m[1].toLowerCase())) + 1 : 0;
    const of = n ? choices.find((a) => a.n === n) : undefined;
    // A bare "no", with two to answer, is for neither.
    if (!of) return fits(text, labels.filter((x) => x.core || choices.length === 1));
    const agrees = of && yesNo(of, /^\W*n/i.test(text.slice(m![0].length)) ? "no" : "yes");
    const said = text.slice(m![0].length);
    const its = fits(said, labels.filter((x) => x.n === n));
    return its.length || !agrees || !/^\W*(?:yes|yeah|yep|no|nope)\W*$/i.test(said) ? its : labels.filter((x) => x.n === n && x.letter === (/^\W*n/i.test(said) ? agrees.no : agrees.yes).letter);
  };
  // Each part is one option's label, and no two are for one decision.
  const parts = text.split(/[.,;\n]+|\s+and\s+(?=\S)/i).filter((x) => /\w/.test(x) && !/^\s*(?:please|thanks|thank you|ok|okay|sure)\s*$/i.test(x));
  const whole = part(text);
  const found = whole.length === 1 ? [whole] : parts.map(part);
  if (!found.length || found.some((f) => f.length !== 1) || new Set(found.map((f) => f[0].n)).size < found.length) return null;
  // Once you've talked of other things, words may be about those: only a numbered answer is one.
  if (words === "own" && !(whole.length === 1 ? [text] : parts).every((x) => NUMBERED.test(x))) return null;
  return Object.fromEntries(found.map((f) => [f[0].n, f[0].letter]));
}
