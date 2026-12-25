// A block's words as they were written: no HTML in them means anything
// (blockText.ts), so nothing in a block loads, hides or is pressed.
import { wordsOf } from "../../nebula/blockText";

/** `links` only where the words aren't sent back. */
export function Words({ text, links = false }: { text: string; links?: boolean }) {
  return (
    <>
      {wordsOf(text, links).map((w, i) =>
        w.href ? (
          <a key={i} href={w.href} title={w.href}>
            {w.text}
          </a>
        ) : w.as === "code" ? (
          <code key={i}>{w.text}</code>
        ) : w.as === "bold" ? (
          <strong key={i}>{w.text}</strong>
        ) : (
          w.text
        ),
      )}
    </>
  );
}
