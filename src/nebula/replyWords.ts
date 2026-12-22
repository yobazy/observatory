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
const AGREES = /^\s*(?:yes|yeah|yep|sure|go ahead|go for it|do it|please do)\b/i;
const REFUSES = /^\s*(?:no|nope|don'?t|do not)\b/i;
const BOTH = /\s*\b(?:(?:with|to|for)\s+)?(?:both|all)(?: of them)?\b\s*/i;

/** The one yes and the one no a decision offers. */
function yesNo(a: Ask) {
  const yes = a.options.filter((o) => YES.test(o.label));
  const no = a.options.filter((o) => NO.test(o.label));
  return yes.length === 1 && no.length === 1 ? { yes: yes[0], no: no[0] } : null;
}

export function answerInWords(choices: readonly Ask[], text: string, words: Words): Record<number, string> | null {
  if (!words || !choices.length || text.includes("?") || text.length > 200) return null;
  const agree = AGREES.test(text);
  if (agree || REFUSES.test(text)) {
    const all = BOTH.test(text);
    const asks = choices.map((a) => ({ a, yn: yesNo(a) }));
    if ((all ? words === true && choices.length > 1 : choices.length === 1) && asks.every((x) => x.yn)) {
      const said = wordsOf(all ? text.replace(BOTH, " ") : text).filter((w) => !["yeah", "yep", "sure", "nope", "for", "don't", "don’t", "not"].includes(w));
      const own = new Set(asks.flatMap(({ a, yn }) => wordsOf(`${a.text} ${(agree ? yn!.yes : yn!.no).label} ${(agree ? yn!.yes : yn!.no).detail ?? ""}`)));
      const its = said.filter((w) => !FILLER.has(w));
      if (its.every((w) => own.has(w)) && (words !== "own" || its.length)) return Object.fromEntries(asks.map(({ a, yn }) => [a.n, (agree ? yn!.yes : yn!.no).letter]));
    }
  }
  // Each part is one option's label, and no two are for one decision.
  const parts = text.split(/[.,;\n]+|\s+and\s+(?=\S)/i).map(core).filter(Boolean);
  const labels = choices.flatMap((a) => a.options.map((o) => ({ n: a.n, letter: o.letter, words: core(o.label) }))).filter((x) => x.words);
  const whole = labels.filter((x) => x.words === core(text));
  const found = whole.length === 1 ? [whole] : parts.map((p) => labels.filter((x) => x.words === p));
  if (!found.length || found.some((f) => f.length !== 1) || new Set(found.map((f) => f[0].n)).size < found.length) return null;
  // One word, once you've talked of other things, may be about those.
  if (words === "own" && found.some((f) => !f[0].words.includes(" "))) return null;
  return Object.fromEntries(found.map((f) => [f[0].n, f[0].letter]));
}
