// Which picture is which option's, only when the reply says so: named in the
// option's own words, or on a line that starts with its letter ("B: `b.png`",
// "**Option B · Minimal** ![](b.png)"). A picture two options claim, or one
// no letter is on, is nobody's: a guess could send you the wrong design. Pure,
// tested in tests/homeDecideCard.test.mjs.
import { optionText } from "../askOptions.ts";
import { imagesIn } from "../replyImages.ts";
import type { Ask, Card } from "../replycard.ts";

export interface Mapped {
  /** Each option's pictures, by letter; an option without any isn't here. */
  by: Record<string, string[]>;
  /** The pages (.html) its line names, to open in the preview. */
  pages: Record<string, string[]>;
  /** Pictures the reply names and doesn't tie to an option. */
  loose: string[];
}

const LETTER = /^\s*(?:[-*>]\s+)?(?:#{1,6}\s+)?(?:\*\*|__)?(?:(?:option|version|direction|mockup)\s+)?\(?([A-Z])\)?(?:\*\*|__)?\s*(?:[:.)·–—-]|\s(?=[`!/[]))/i;
const PAGE = /`((?:~\/|\/|\.{1,2}\/|[\w.@-]+\/)[^`\n]*\.html?)`|\]\(<?((?!https?:)[^)\s>]+\.html?)>?\)|(?:^|[\s("'[])(\/(?!\/)[^\s`)"'\]]+\.html?)\b/gi;

export const pagesIn = (text: string): string[] => [...new Set([...text.matchAll(PAGE)].map((m) => m[1] ?? m[2] ?? m[3]))];

export function mapPictures(card: Pick<Card, "body" | "asksNote" | "details" | "images" | "asks">, ask: Ask): Mapped {
  const letters = new Set(ask.options.map((o) => o.letter));
  const named = ask.options.map((o) => [o.letter, optionText(o)] as const);
  // "B:" on a line of its own is this question's B only while there's one question.
  const lines =
    card.asks.filter((a) => a.options.length).length === 1
      ? [card.body, card.asksNote, card.details ?? ""]
          .join("\n")
          .split("\n")
          .flatMap((l) => {
            const m = LETTER.exec(l);
            return m && m[1] === m[1].toUpperCase() && letters.has(m[1]) ? [[m[1], l] as const] : [];
          })
      : [];
  const claims = (find: (text: string) => string[]) => {
    const who = new Map<string, Set<string>>();
    for (const [letter, text] of [...named, ...lines]) for (const p of find(text)) who.set(p, (who.get(p) ?? new Set()).add(letter));
    const by: Record<string, string[]> = {};
    for (const [path, of] of who) if (of.size === 1) (by[[...of][0]] ??= []).push(path);
    return by;
  };
  const by = claims(imagesIn);
  const mapped = new Set(Object.values(by).flat());
  return { by, pages: claims(pagesIn), loose: card.images.filter((p) => !mapped.has(p)) };
}
