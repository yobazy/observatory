// Answering many Decisions at once (Inbox.tsx): what each card is about to
// be told, in words, to read before it goes; and taking back "Pick
// recommended". Pure, so its tests run under Node.
import { optionText } from "./askOptions.ts";
import type { Answer, Earlier } from "./inboxAnswers.ts";
import { typedAnswers, type Ask, type Card } from "./replycard.ts";

const plain = (s: string) =>
  s
    .replace(/(\*\*|`)/g, "")
    .replace(/\s*\(recommended[^)]*\)\s*/i, " ")
    .replace(/\s+/g, " ")
    .trim();

/** One thing an answer says: the question, and your answer in its words. */
export interface SaidLine {
  asked: string;
  said: string;
}

function lines(asks: readonly Ask[], picks: Readonly<Record<number, string>>): SaidLine[] {
  return Object.entries(picks)
    .filter(([, l]) => l.trim())
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([n, l]) => {
      const ask = asks.find((q) => q.n === Number(n));
      const option = ask?.options.find((o) => o.letter === l);
      return { asked: ask ? plain(ask.text) : `Decision ${n}`, said: option ? plain(option.label) || plain(optionText(option)) || l : plain(l) };
    });
}

/** All a card's answer says, as `outgoing` sends it: its picks, what you
 *  typed, then answers to earlier replies. */
export function saidLines(card: Card | null, earlier: readonly Earlier[], a: Answer, words = true): SaidLine[] {
  // Answers typed ("1 B, 2 A") read as picks do, unless one of them is
  // picked as well: then what you typed is shown as it is.
  const typed = typedAnswers(card, a.draft, words);
  const clash = Object.keys(typed.picks).some((n) => a.picks[Number(n)]?.trim());
  const rest = (clash ? a.draft : typed.rest).trim();
  return [
    ...lines(card?.asks ?? [], clash ? a.picks : { ...a.picks, ...typed.picks }),
    ...(rest ? [{ asked: "", said: `“${rest}”` }] : []),
    ...earlier.flatMap((d) => lines(d.asks, a.back[d.entry] ?? {})),
  ];
}

/** `now` with each answer in `made` put back to what it was in `before`,
 *  but for the ones you've changed or sent since. */
export function takeBack(now: Readonly<Record<string, Answer>>, made: Readonly<Record<string, Answer>>, before: Readonly<Record<string, Answer>>): Record<string, Answer> {
  const out = { ...now };
  for (const [id, a] of Object.entries(made)) {
    if (now[id] !== a) continue;
    if (before[id]) out[id] = before[id];
    else delete out[id];
  }
  return out;
}
