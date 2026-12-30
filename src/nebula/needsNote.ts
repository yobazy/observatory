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

const NOTHING_NOW = /^[-*•\s]*(?:nothing|none)(?:\s+(?:(?:right |for )?now|yet|from you|needed|to do|only you can do))*\s*[.!]\s+/i;
const WORK = String.raw`(?:(?:the|its|your|all|all the|these|both|other)\s+)*(?:ci|review|reviews|checks?|tests?|build|run)`;
const PASSED = String.raw`(?:it|they|${WORK})\s+(?:pass(?:es)?|finish(?:es)?|go(?:es)?\s+green|(?:is|are)\s+(?:green|done|in))`;
/** Another thread, by its part in the work: a reviewer's fixes are its to make. */
const PR = String.raw`(?:it|this|the pr|the pull request|#\d+)`;
const AUTHOR = String.raw`(?:(?:the|its|#\d+'s|the pr's)\s+(?:author|builder)(?:\s+of\s+${PR})?|the\s+(?:author|builder)?\s*(?:thread|agent)\s+that\s+(?:built|wrote|opened)\s+${PR})`;
const FIX = String.raw`(?:(?:the|this|both|these|all)\s+)?(?:(?:one|two|three)\s+)?(?:fix(?:es)?|changes?)`;
const AGAIN = String.raw`(?:,?\s+(?:and\s+)?then\s+(?:it|the pr|#\d+|the new commit)\s+needs\s+(?:a\s+(?:fresh|new)|another|one more)\s+review)?`;
/** What an author is doing about it, one part of "has them, and is editing the fix". */
const AT_IT = String.raw`(?:asked for (?:my|the|these) (?:findings|review|notes)|(?:already\s+)?has\s+(?:them|it|(?:my|the)\s+(?:findings|review|notes))|is\s+(?:(?:already|now|still)\s+)?(?:(?:editing|making|writing|pushing|working on)\s+${FIX}|fixing\s+(?:it|them|this|these|both)))`;
/** The sentences that say work gets on by itself, whole: someone or something
 *  named, what it does, and at most what sets it off. A list of what may be
 *  said, since one of what may not always misses some: a question hidden is
 *  worse than a "nothing" shown. */
const BY_ITSELF = new RegExp(
  String.raw`^(?:(?:once|when|after)\s+${PASSED},\s+)?(?:` +
    String.raw`(?:the|a)\s+(?:reviewer|lead)(?:\s+(?:agent|on\s+(?:the\s+)?pc))*\s+(?:will\s+)?(?:merges?|picks?|takes?|reviews?|checks?)\s+(?:it|them|this|#\d+)(?:\s+(?:up|in|from here))?` +
    String.raw`|${WORK}\s+(?:is|are)\s+(?:still\s+)?running` +
    String.raw`|(?:i'm|i am)\s+(?:still\s+)?watching\s+(?:it|them|${WORK})` +
    String.raw`|(?:it's|it is|#\d+ is)\s+on\s+(?:its|the)\s+way(?:\s+to\s+main)?` +
    String.raw`|(?:it|#\d+)\s+(?:merges|goes in)\s+by\s+itself` +
    String.raw`|(?:i'll|i will)\s+(?:merge\s+(?:it|them|#\d+)|carry\s+on)` +
    String.raw`|${AUTHOR}\s+${AT_IT}(?:,?\s+(?:and\s+)?${AT_IT})?(?:,?\s+(?:and\s+)?${AT_IT})?` +
    String.raw`|${AUTHOR}\s+(?:can|will)\s+(?:make\s+${FIX}|fix\s+(?:it|them|this|these|both))${AGAIN}` +
    String.raw`|${FIX}\s+(?:is|are|goes|go)\s+(?:back\s+)?(?:for|to)\s+${AUTHOR}${AGAIN}` +
    String.raw`)(?:\s+(?:once|when|after)\s+(?:${PASSED}|ci))?[.!]?$`,
  "i",
);
function goesOn(note: string): boolean {
  const said = note.replace(/\*\*|__/g, "").replace(/’/g, "'").trim();
  const m = NOTHING_NOW.exec(said);
  if (!m) return false;
  const rest = said.slice(m[0].length);
  return !/\n\s*\n|\n\s*(?:[-*•]|\d+[.)])\s|```|~~~/.test(rest) && rest.split(/(?<=[.!])\s+/).every((s) => BY_ITSELF.test(s.trim()));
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
