// Answers given in a decision's own words, not its letters: "resend tonight,
// and open a PR", "go ahead", "yes, merge it". Only when nothing else could
// be meant: the words are one option's label, whole, or agree to the one
// yes or no there is.
import type { Ask } from "./replycard.ts";

/** Whether plain words may be an answer; "own": only with words of the decision's, as other things were said since. */
export type Words = boolean | "own";

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? [];
const FILLER = new Set(["please", "thanks", "thank", "you", "go", "ahead", "do", "it", "that", "the", "a", "an", "to", "yes", "no", "lets", "let's", "let’s", "ok", "okay", "then", "with", "just"]);
/** A label's words as said: "Open a PR" is "open PR" too. */
const core = (text: string) => wordsOf(text).filter((w) => !FILLER.has(w)).join(" ");
const YES = /^\W*yes\b/i;
const NO = /^\W*no\b/i;
const AGREES = /^\s*(?:yes|yeah|yep|sure|go ahead|go for it|do it|please do|sounds good|looks good)\b/i;
const REFUSES = /^\s*(?:no|nope|don['’]?t|do not)\b/i;
const DONT = /\b(?:don['’]?t|do not|not|never)\b/i;
const PAUSE = /^\s*(?:(?:oh|no|please|just|ok|okay|actually)\s+)*(?:wait|stop|hold(?: on| off)?|hang on|cancel|not yet|never ?mind)(?: a (?:sec|second|minute|moment|bit))?[\s.!]*$/i;
const BOTH = /\s*\b(?:(?:with|to|for)\s+)?(?:both|all)(?: of them)?\b\s*/i;

const NUMBERS = [["1", "one", "first"], ["2", "two", "second"], ["3", "three", "third"], ["4", "four", "fourth"], ["5", "five", "fifth"], ["6", "six", "sixth"]];
const NUMBERED = /^\s*(?:the\s+|number\s+|for\s+)?([1-6]|one|two|three|four|five|six|first|second|third|fourth|fifth|sixth)(?:\s+one)?\s*[:,.)]?\s+(?:is\s+)?(?=\S)/i;
const LEADS_IN = /^\s*(?:(?:ok|okay|sure|yes|yeah|just|i think|i'd|i’d|let'?s|(?:i'?ll )?go with|go for|pick|choose)\b[\s,]*)+/i;

/** The one yes and the one no a decision offers. */
function yesNo(a: Ask) {
  const yes = a.options.filter((o) => YES.test(o.label));
  const no = a.options.filter((o) => NO.test(o.label));
  return yes.length === 1 && no.length === 1 ? { yes: yes[0], no: no[0] } : null;
}

export function answerInWords(choices: readonly Ask[], raw: string, words: Words): Record<number, string> | null {
  // "No, don't merge it" is one no; "yes to 1, no to 2" and "1 yes 2 no" are "1 yes, 2 no".
  const text = raw
    .replace(/^\s*(?:no|nope)[\s,.]+(?=(?:don['’]?t|do not)\b)/i, "")
    .replace(/\b(yes|yeah|yep|no|nope)\s+(?:to|for|on)\s+(\d)\b/gi, "$2 $1")
    .replace(/(\b\d\s+(?:yes|yeah|yep|no|nope))\s+(?=\d\s+(?:yes|yeah|yep|no|nope)\b)/gi, "$1, ");
  if (!words || !choices.length || text.includes("?") || text.length > 200) return null;
  // "Yeah, no" and "no, do it" say both; "wait" may only mean hold on.
  const agree = AGREES.test(text);
  if ((agree && /\b(?:no|nope)\b/i.test(text)) || (REFUSES.test(text) && /\b(?:yes|yeah|yep|sure|go ahead|go for it|do it)\b/i.test(text))) return null;
  if (text.split(/[.,;\n]+|\s+and\s+/i).some((x) => PAUSE.test(x))) return null;
  // "Don't send them" says no to sending, never yes to a "No, send them".
  const dont = !agree && /^\s*(?:don['’]?t|do not)\b/i.test(text);
  if (!dont && DONT.test(text)) return null;
  if (words === true && (agree || REFUSES.test(text))) {
    const all = BOTH.test(text);
    const asks = choices.map((a) => ({ a, yn: yesNo(a) }));
    if ((all ? choices.length > 1 : choices.length === 1) && asks.every((x) => x.yn)) {
      const said = wordsOf(all ? text.replace(BOTH, " ") : text).filter((w) => !["yeah", "yep", "sure", "nope", "for", "sounds", "looks", "good", "don't", "don’t", "dont", ...(dont ? ["not"] : [])].includes(w));
      const own = new Set(asks.flatMap(({ a, yn }) => wordsOf(`${agree || dont ? a.text : ""} ${(agree || dont ? yn!.yes : yn!.no).label} ${(agree || dont ? yn!.yes : yn!.no).detail ?? ""}`)));
      const refused = new Set(dont ? asks.flatMap(({ yn }) => wordsOf(yn!.no.label).filter((w) => !own.has(w))) : []);
      const its = said.filter((w) => !FILLER.has(w));
      if (its.every((w) => own.has(w) && !refused.has(w)) ) return Object.fromEntries(asks.map(({ a, yn }) => [a.n, (agree ? yn!.yes : yn!.no).letter]));
    }
  }
  if (dont) return null;
  const labels = choices.flatMap((a) => a.options.map((o) => ({ n: a.n, letter: o.letter, core: core(o.label), all: wordsOf(o.label).join(" ") })));
  // "Go with you and David": what opens it and thanks aside, the label word for word.
  const bare = (part: string) => wordsOf(part.replace(LEADS_IN, "").replace(/[\s,]*\b(?:please|thanks|thank you)[\s.!]*$/i, "")).join(" ");
  const fits = (part: string, among: typeof labels) => {
    const exact = among.filter((x) => x.all && x.all === bare(part));
    return exact.length ? exact : among.filter((x) => x.core && x.core === core(part));
  };
  // "1 tonight, 2 yes": its number says which decision.
  const part = (text: string) => {
    const m = NUMBERED.exec(text);
    const n = m ? NUMBERS.findIndex((words) => words.includes(m[1].toLowerCase())) + 1 : 0;
    const of = n ? choices.find((a) => a.n === n) : undefined;
    // A bare "no", with two to answer, is for neither.
    if (!of) return fits(text, labels.filter((x) => x.core || choices.length === 1));
    const agrees = yesNo(of);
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
