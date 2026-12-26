// Which picture is which option's, only when the reply says so: named in the
// option's own words, or on a line that starts with its letter ("B: `b.png`",
// "**Option B · Minimal** ![](b.png)"). A picture two options claim, or one no
// letter is on, is nobody's: a guess could have you pick the wrong design.
// Pure, tested in tests/optionPictures.test.mjs.
import { optionText } from "./askOptions.ts";
import { imagesIn } from "./replyImages.ts";
import type { Ask, Card } from "./replycard.ts";

const LETTER = /^\s*(?:[-*>]\s+)?(?:#{1,6}\s+)?(?:\*\*|__)?(?:(?:option|version|direction|mockup)\s+)?\(?([A-Z])\)?(?:\*\*|__)?\s*(?:[:.)·–—-]|\s(?=[`!/[]))/i;

/** Each option's pictures, by letter; one without any isn't here. */
export function optionPictures(card: Pick<Card, "body" | "asksNote" | "details" | "asks">, ask: Ask): Record<string, string[]> {
  const letters = new Set(ask.options.map((o) => o.letter));
  // "B:" on a line of its own is this question's B only while there's one question.
  const alone = card.asks.filter((a) => a.options.length && !a.superseded).length === 1;
  const lines = !alone
    ? []
    : [card.body, card.asksNote, card.details ?? ""]
        .join("\n")
        .split("\n")
        .flatMap((l) => {
          const m = LETTER.exec(l);
          return m && m[1] === m[1].toUpperCase() && letters.has(m[1]) ? [[m[1], l] as const] : [];
        });
  const who = new Map<string, Set<string>>();
  for (const [letter, text] of [...ask.options.map((o) => [o.letter, optionText(o)] as const), ...lines])
    for (const p of imagesIn(text)) who.set(p, (who.get(p) ?? new Set()).add(letter));
  const by: Record<string, string[]> = {};
  for (const [path, of] of who) if (of.size === 1) (by[[...of][0]] ??= []).push(path);
  return by;
}
