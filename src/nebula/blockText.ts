// The words in a reply's block (replyBlocks.ts), which an agent wrote and you
// may send back. They're drawn as they are, never as HTML: only `code`,
// **bold** and, where nothing is sent, a web link mean anything. What's on
// screen is then all that's there. Pure.

export type Word = { text: string; as?: "code" | "bold"; href?: string };

// Bold is round words, not the ** of "/node_modules/** and dist/**".
const MARKS = /`([^`\n]+)`|(?<![^\s(])\*\*(?=[\p{L}\p{N}])([^*\n]{0,300}[\p{L}\p{N}.:!?)])\*\*(?![^\s.,:;!?)])/gu;
const LINKED = /`([^`\n]+)`|(?<![^\s(])\*\*(?=[\p{L}\p{N}])([^*\n]{0,300}[\p{L}\p{N}.:!?)])\*\*(?![^\s.,:;!?)])|\[([^[\]\n]{1,200})\]\((https?:\/\/[^\s()<>]{1,500})\)/gu;

/** `text` as words to draw; `links` where it isn't sent anywhere. */
export function wordsOf(text: string, links = false): Word[] {
  const out: Word[] = [];
  let at = 0;
  for (const m of text.matchAll(links ? LINKED : MARKS)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push(m[1] ? { text: m[1], as: "code" } : m[2] ? { text: m[2], as: "bold" } : { text: m[3], href: m[4] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The same with the marks off, for a label read aloud. */
export const saidPlainly = (text: string): string => wordsOf(text).map((w) => w.text).join("");

/** Characters that take no room or turn the text round: they'd be sent
 *  without ever being seen. Those that join or shape emoji and letters stay,
 *  one at a time. */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff0-\ufffb]|[\ufe00-\ufe0e\u{e0000}-\u{e0fff}]/gu;
export const seen = (text: string): string => text.replace(UNSEEN, "").replace(/([\u200c\u200d\ufe0f])\1+/g, "$1").replace(/\u2800/g, " ");

/** On one line, each gap one space, as the screen shows it. */
export const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
