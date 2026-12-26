// What a review said of a pull request, from the comment it left there
// ("**Review verdict: PASS**", "Break-in review: FAIL, 2 problems"). A
// reviewer on your own GitHub account can't approve its own account's pull
// request, so the verdict is a comment. Only a line that opens with the
// verdict counts, and only from someone who can write to the repo. Pure, so
// its tests run under Node.

export interface PrVerdict {
  pass: boolean;
  /** How many problems it says it found; null when it doesn't say. */
  problems: number | null;
  /** When it was posted, ms. */
  at: number;
}

/** "Review verdict: ", "## Break-in review: ". */
const LEAD = /^(?:#?[\w-]+ ){0,4}(?:(?:re-)?review|verdict)\b(?: verdict)?(?: (?:of|for|on) (?:PR )?#?\w+)?\s*[:—–-]\s*/i;
const PASS = /^(?:pass(?:es|ed)?\b|(?:safe|good|ready|ok|okay) to merge\b|looks good\b|lgtm\b|approved?\b)/i;
/** "No changes needed", or one that passed and is only held: not a FAIL,
 *  unless it counts problems too. */
const NOT_FAIL = /^(?:(?:no|none|nothing|zero|0|your)\b|not (?:yet|merging|merged)\b[^.]*\b(?:on hold|held|draft|labell?ed|nothing|no (?:\w+ )?(?:problems?|bugs?|issues?|changes?|fix(?:es)?))\b)/i;
const FAIL =
  /^(?:fail(?:s|ed)?\b|(?:do not|don['’]t) merge\b|not (?:yet|safe|ready|merging|merged)\b|changes (?:needed|requested)\b|(?:[\w-]+ ){1,3}(?:is |are )?needed(?: before (?:the )?merg\w+|, not merged)\b|blocked\b)/i;
/** A reviewer told to end on its verdict does: "VERDICT: FAIL", the last line. */
const LAST = /(?:^|\n)[*_`]*VERDICT:\s*(PASS|FAIL)[*_`.]*\s*$/;
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const COUNT = new RegExp(`\\b(\\d{1,2}|${WORDS.join("|")}) (?:[a-z-]+ ){0,2}(?:problem|bug|issue|finding|blocker)s?\\b`, "i");

/** The verdict a comment opens with, or null when it isn't one. */
export function verdictIn(body: string, at: number): PrVerdict | null {
  const first = body.split("\n").find((l) => l.trim());
  if (!first) return null;
  const line = first
    .replace(/^[\s#>*_-]+/, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^[✅❌🟢🔴]️?\s*/u, "")
    .trim();
  const said = line.replace(LEAD, "");
  const last = LAST.exec(body)?.[1];
  if (last ? last === "FAIL" : FAIL.test(said) && (!NOT_FAIL.test(said) || (/^not/i.test(said) && COUNT.test(said)))) {
    const n = COUNT.exec(body.slice(0, 600))?.[1].toLowerCase();
    const problems = n === undefined ? null : /^\d/.test(n) ? Number(n) : WORDS.indexOf(n);
    return { pass: false, problems: problems || null, at };
  }
  return last || PASS.test(said) ? { pass: true, problems: null, at } : null;
}

const CAN_WRITE = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** A verdict with the comment that gave it. */
export interface SaidVerdict extends PrVerdict {
  body: string;
  url: string;
}

type Comment = { authorAssociation?: unknown; body?: unknown; createdAt?: unknown; url?: unknown };

/** Every verdict among a pull request's comments, as GitHub gives them, the
 *  oldest first. */
export function verdictsOf(comments: readonly Comment[]): SaidVerdict[] {
  return comments
    .flatMap((c) => {
      const at = Date.parse(String(c.createdAt));
      if (!CAN_WRITE.has(String(c.authorAssociation)) || typeof c.body !== "string" || !Number.isFinite(at)) return [];
      const v = verdictIn(c.body, at);
      return v ? [{ ...v, body: c.body, url: typeof c.url === "string" ? c.url : "" }] : [];
    })
    .sort((a, b) => a.at - b.at);
}

/** The latest verdict among a pull request's comments. */
export function latestVerdict(comments: readonly Comment[]): PrVerdict | null {
  const v = verdictsOf(comments).at(-1);
  return v ? { pass: v.pass, problems: v.problems, at: v.at } : null;
}
