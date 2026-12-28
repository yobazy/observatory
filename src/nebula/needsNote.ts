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
/** A sentence about someone or something else getting on with it. */
const ELSEWHERE = /^(?:the|it|its|it's|i'm|i'll|i|this|that|once|when|ci|#\d+|pr)\b/i;
/** Words that make the rest yours: said to you, a question, or a condition. */
const YOURS = /\b(?:you|your|yours|you're|you've|you'd|please|unless|but|except|or)\b|\?/i;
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
