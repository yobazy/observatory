// "More context" on a question in a chat's reply (All projects and the
// Assistant), as a project lead's desk has it (leadDesk.ts unclearLine). It
// isn't an answer: no reading of one finds any in it (openDecisions.ts), and
// asked again in the same words the question takes the old one's place
// (askVersions.ts), so the others stay open. Pure, tested in
// tests/moreContext.test.mjs.
const STARTS = 'More context, please, before I answer "';
const THEN = "\" This isn't an answer to it, or to anything else you asked. Check how it stands now. If it's over, tell me so. If not, ask it again under **Needs you**: \"";
const ENDS = ".\", that same question word for word, and its lettered choices, all on one line. Then say what it's about, how it came up, and what each choice changes for me.";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** What asks for it, with the question's own words, bold and all: that's how
 *  it's known again. It keeps its number, so "1 A" can't mean two of them. */
export const contextLine = (question: string, n: number): string => STARTS + oneLine(question) + THEN + n + ENDS;

/** The question a line asks for more on, null for any other. */
export function contextOf(line: string): string | null {
  const to = line.lastIndexOf(THEN);
  return line.startsWith(STARTS) && to > 0 && line.endsWith(ENDS) ? line.slice(STARTS.length, to) : null;
}

/** Whether `texts`, what you've said since, ask for more on `question`. */
export const contextAsked = (question: string, texts: readonly string[]): boolean => texts.some((t) => t.split("\n").some((l) => contextOf(l.trim()) === oneLine(question)));

/** That line as the chat shows it. */
export function contextShort(line: string): string | null {
  const q = contextOf(line);
  if (q === null) return null;
  const plain = q.replace(/\*\*|__|`/g, "");
  return `More context on “${plain.length > 80 ? `${plain.slice(0, 79).trimEnd()}…` : plain}”`;
}
