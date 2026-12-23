// How an answer is said out loud to the pet, past the letters and option names
// every reply reads (replyWords.ts): "ok", "the second one", "whatever you
// recommend", and "no, make that B" just after answering. Only for its box,
// which says what your words will answer before they go, and sends letters.
import { readCard, type Ask } from "./replycard.ts";
import { suggested } from "./replyPicks.ts";
import { turnedRound } from "./replyWords.ts";

const END = "(?:[\\s,]+(?:please|thanks|thank you|then))*[\\s.!]*$";
const LEAD = "^\\s*(?:(?:ok|okay|yes|yeah|um|uh|well|so|just|let'?s|i'?ll|i'?d|i think|go (?:with|for)|do|take|pick|choose|use)\\b[\\s,]*)*";
const FINE = new RegExp(`^\\s*(?:ok|okay|alright|that['’]?s (?:fine|ok|okay|good|great)|(?:sounds |that sounds )?fine by me|fine with me|(?:that )?works(?: for me)?|(?:yes|yeah|ok|okay)[\\s,]+that['’]?s fine)(?:[\\s,]+(?:then|please))?[\\s.!]*$`, "i");
const WOULD_SAY = /^\s*(?:i['’]?d|i would|i['’]?ll) say\s+/i;
const NTH = new RegExp(`${LEAD}(?:the\\s+)?(first|second|third|fourth|last)(?:\\s+(?:one|option|choice))${END}`, "i");
const YOURS = new RegExp(`${LEAD}(?:what(?:ever)? you(?:['’]d)? (?:recommend(?:ed)?|suggest(?:ed)?|think(?:['’]s| is) best)|(?:the |your )?(?:recommended|suggested)(?: one| ones| option| options)?|your (?:recommendation|suggestion|pick|choice)s?)${END}`, "i");
/** Said of more than one: "the recommended ones", "whatever you recommend". */
const ALL_OF = /\b(?:ones|options|recommendations|suggestions|picks|choices|what(?:ever)?)\b/i;
/** May only mean hold on, whatever option it opens. */
export const HOLDS = /^(?:wait|stop|hold|hold on|hold off|hang on|cancel|not yet|never ?mind)$/;

/** `text` as "1 A" (or a plainer way to say it), or null when it isn't one of these. */
export function saidLoosely(answer: string, open: readonly Ask[], text: string): string | null {
  if (text.includes("?")) return null;
  if (WOULD_SAY.test(text)) return text.replace(WOULD_SAY, "");
  // One question that a yes or no answers.
  if (open.length === 1 && FINE.test(text)) return "yes";
  const nth = open.length === 1 ? NTH.exec(text)?.[1].toLowerCase() : undefined;
  if (nth) {
    const { n, options } = open[0];
    const o = nth === "last" ? options[options.length - 1] : options[["first", "second", "third", "fourth"].indexOf(nth)];
    return o ? `${n} ${o.letter}` : null;
  }
  if (YOURS.test(text)) {
    const best = suggested(readCard(answer));
    const picks = open.flatMap((a) => (best[a.n] ? [`${a.n} ${best[a.n]}`] : []));
    // "The recommended one", with two that have one, could be either.
    return picks.length === 1 || (picks.length && ALL_OF.test(text)) ? picks.join(", ") : null;
  }
  return null;
}

const CORRECTS = /^\W*(?:(?:oh|ok|okay|hmm|and)[\s,.]+)*(?:actually|sorry|no|wait|oops|correction|i mean[t]?|scratch that|on second thoughts?|i(?:['’]ve)? changed my mind|(?:change|switch|make) (?:it|that)|not [a-z][\s,]+(?:but\s+)?[a-z][\s.!]*$)\b/i;
/** Says outright that it's a change, whatever was asked since. */
const OUTRIGHT = /\b(?:change|switch|make) (?:it|that)\b|\bi mean[t]?\b|\bcorrection\b|\bscratch that\b|\bchanged my mind\b|\bsecond thoughts?\b/i;

/** Whether `text` is worded as changing an answer; "outright", beyond doubt. */
export const corrects = (text: string): false | true | "outright" => !text.includes("?") && CORRECTS.test(text) && (OUTRIGHT.test(text) ? "outright" : true);

/** The letter `text` changes the answer to `asked` to, or null: "no, make that B", "actually Monday". */
export const changedTo = (asked: Ask, text: string): string | null => turnedRound(asked, text);
