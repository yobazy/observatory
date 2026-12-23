// Reply on a message's hover toolbar (S120): the message quoted in the reply
// box, as a text selection's "Reply about this" already does. Free of the
// app, so its tests run under plain Node.
import { passageText } from "./replyPassage.ts";

/** What Reply quotes: the message's first `max` characters, read as they
 *  show, without Markdown's ** __ and ` marks. */
export function messageQuote(text: string, max = 200): string {
  const t = text.replace(/(\*\*|__|`)/g, "").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** What goes out with a quote: a reply's part as "your reply", one of your
 *  own messages as "my message", then what you said. */
export function quotedText(quote: string, said: string, mine = false): string {
  const out = passageText(quote, said);
  return mine ? out.replace(/^About this part of your reply:/, "About this part of my message:") : out;
}
