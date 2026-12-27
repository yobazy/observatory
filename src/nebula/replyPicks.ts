// Which of its options a reply recommends (replycard.ts reads the rest of it).
import { optionText } from "./askOptions.ts";
import { answersIn, type Card } from "./replycard.ts";

// An option the reply marks as its pick, anywhere in its label: "(recommended)", "*(my pick)*", "(Recommended — why,
// but slower)", "(recommended for now)"; not a condition ("(recommended only if…)", "(…, but only if…)", "(… — if…)")…
export const MARKED = /\((?:recommended|my pick)(?:\s*(?:[;:,—–-]|for now\b)(?!\s*(?:but\s+only|only\s+(?:if|when)|if)\b)[^)]*)?\s*\)/i;
// …or said at its end: "today, my pick", "today — recommended".
export const ENDS_MARKED = /(?:,|\s[—–-])\s*(?:\*|_)?(?:recommended|my pick)(?:\*|_)?\.?\s*$/i;

/** The answers a card recommends, for the reply box to offer: what follows
 *  "I'd pick" (or "I'd go with", "I recommend"), else each question's
 *  "(recommended)" or all-bold option. Empty when it recommends nothing. */
export function suggested(card: Card): Record<number, string> {
  const said =
    /\bI(?:'d| would)?\s+(?:pick|go with|recommend|lean(?: towards?)?)\s+(.+)/i.exec(`${card.asksNote}\n${card.body}`) ??
    // "My picks: 1A, 2B", "My pick is 1A."
    /\bmy picks?(?:\s+(?:is|are|would be))?\s*[:-]?\s+(.+)/i.exec(`${card.asksNote}\n${card.body}`);
  const picked = said ? answersIn(said[1].replace(/\*\*|__/g, "")) : {};
  const known = Object.entries(picked).filter(([n, l]) => card.asks.some((a) => a.n === Number(n) && a.options.some((o) => o.letter === l)));
  if (known.length) return Object.fromEntries(known.map(([n, l]) => [Number(n), l]));
  const out: Record<number, string> = {};
  for (const a of card.asks) {
    // "I'd go with **C**." said under the question itself, or "(my pick: C)".
    const own =
      /\bI(?:'d| would)?\s+(?:pick|go with|recommend|lean(?: towards?)?)\s+(?:\*\*|__)?([A-Z])\b/.exec(a.text) ??
      /\b(?:[Mm]y pick|[Rr]ecommended)(?:\s+is\s*|\s*:\s*)(?:\*\*|__)?([A-Z])(?![\w-])/.exec(a.text);
    if (own && a.options.some((o) => o.letter === own[1])) {
      out[a.n] = own[1];
      continue;
    }
    // "(recommended)", also with a reason after it: "(recommended; ships now)",
    // or "*(my pick)*" anywhere in the option.
    const rec = a.options.find((o) => MARKED.test(optionText(o)) || ENDS_MARKED.test(optionText(o)));
    if (rec) out[a.n] = rec.letter;
    // "**B Monday**": the one option written all in bold.
    const bold = a.options.filter((o) => o.bold);
    if (!rec && bold.length === 1) out[a.n] = bold[0].letter;
  }
  return out;
}

const SAYS_PICKS = /^(?:I(?:'d| would)\s+(?:pick|go with|recommend)|My picks?(?:\s+(?:is|are))?:?)\s+/i;
const ONLY_PICKS = /^(?:\d{0,2}\s?[A-Z](?:\s*(?:,|and|·)\s*|\s*(?=[.!]?$)))+[.!]?$/i;
/** The note under a card's questions without a line that only says which it
 *  would pick ("I'd pick **1A, 2B**."), where the options themselves say so. */
export function withoutPicks(card: Card): string {
  const marked = suggested(card);
  return card.asksNote
    .split("\n")
    .filter((l) => {
      const line = l.replace(/\*\*|__/g, "").trim();
      const named = line.replace(SAYS_PICKS, "");
      if (named === line || !ONLY_PICKS.test(named)) return true;
      const picks = Object.entries(answersIn(named));
      return !picks.length || picks.some(([n, letter]) => marked[Number(n)] !== letter);
    })
    .join("\n")
    .trim();
}

/** A card's note as what leads into its questions ("The same three as
 *  before:") and what follows them. Only a first line that ends in a colon
 *  with nothing of its own under it (a list, a command, a quote) leads in. */
export function noteAround(card: Card): { before: string; after: string } {
  const [first, ...rest] = card.asksNote.split("\n");
  const after = rest.join("\n").trim();
  const leads = card.asks.length > 0 && /:(?:\*\*|__)?\s*$/.test(first) && (!after || (!rest[0].trim() && !/^(?:[-*•>|]|\d+[.)]|```|~~~)/.test(after)));
  return leads ? { before: first.trim(), after } : { before: "", after: card.asksNote };
}
