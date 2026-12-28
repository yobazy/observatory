// What a reply's Needs you says when it isn't a numbered decision: whether it
// asks you anything (replycard.ts's asksYou), and the lines a task ends on for
// its lead, which are nobody's question. Pure.

/** A Needs you that opens on there being nothing to do yet ("Nothing until
 *  it finishes. I'm watching the run…"), with no "but" or "unless" after it
 *  in that sentence. Only read so while the work it waits on is running:
 *  "Nothing until you've tried it" asks you something. */
export const onlyWait = (note: string) => /^[-*•\s]*(nothing|none)\b(?![^.\n]*\b(but|unless|except|other than|apart from)\b)/i.test(note.trim());

/** A Needs you that says there's nothing: "Nothing.", "- None", "n/a"; or
 *  that, then only what happens without you: "Nothing now. The reviewer
 *  merges it once its checks pass." */
export const emptyNote = (note: string) => !note.trim() || /^[-*•\s]*(nothing|none|n\/a|—|-)[\s.!:;)—-]*$/i.test(note.trim()) || goesOn(note);

const NOTHING_NOW = /^[-*•\s]*(?:nothing|none)(?:\s+(?:(?:right |for )?now|yet|from you|needed|to do))*\s*[.!]\s+/i;
/** A sentence about something that gets on by itself. What isn't plainly one
 *  still asks: a question hidden is worse than a "nothing" shown. */
const ELSEWHERE = /^(?:the|it|its|it's|i'm|i'll|this|that|once|when|ci|#\d+|pr)\b.*\b(?:merges?|merged|running|runs|watching|check(?:s|ing)|picks? (?:it|this|that) up|on (?:its|the) way|goes (?:in|out)|lands?|carr(?:y|ies) on|keep(?:s)? going)\b/i;
/** Words that make the rest yours: said to you, a question, a condition, or
 *  something it can't get past alone. */
const YOURS =
  /\b(?:you|your|yours|you're|you've|you'd|please|unless|but|except|or|needs?|needed|requires?|waits?|waiting|until|without|after|blocked|stuck|fail\w*|approv\w*|sign\w*|log(?:s|ged)? in|tell|ask\w*|go-ahead|hold|held|manual\w*|try|someone|somebody|anyone|person|decid\w*|decision|answer\w*|confirm\w*|choos\w*|can't|cannot|can not|won't|not|no|key|token|password)\b|\?/i;
function goesOn(note: string): boolean {
  const said = note.replace(/\*\*|__/g, "").replace(/’/g, "'").trim();
  const m = NOTHING_NOW.exec(said);
  if (!m) return false;
  const rest = said.slice(m[0].length);
  return !/\n\s*\n|\n\s*(?:[-*•]|\d+[.)])\s|```|~~~/.test(rest) && !YOURS.test(rest) && rest.split(/(?<=[.!])\s+/).every((s) => ELSEWHERE.test(s));
}

const DONE = /^\s*(?:[-*•]\s+)?[`*_]*DONE[`*_]*\s+(done|blocked|failed):\s*(\S.*?)[`*_]*\s*$/i;

/** The DONE lines a reply ends on, which a task writes for its lead
 *  (workerReport.ts), taken off `lines` and said in words for its Details:
 *  left where they were they read as the last thing it asks you. */
export function takeReport(lines: string[]): string[] {
  const out: string[] = [];
  const fences = lines.filter((l) => /^\s*(```|~~~)/.test(l)).length;
  while (lines.length > 1) {
    const last = lines[lines.length - 1];
    const m = DONE.exec(last);
    if (fences % 2 || (last.trim() && !m)) break;
    lines.pop();
    if (m) out.unshift(`Told its lead ${m[1].toLowerCase()}: ${m[2].split(/\s+\|\s+/).join(" · ")}`);
  }
  return out;
}
