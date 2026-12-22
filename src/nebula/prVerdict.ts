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
const LEAD = /^(?:[\w-]+ ){0,4}(?:review|verdict)\b(?: verdict)?(?: (?:of|for|on) #?\w+)?\s*[:—–-]\s*/i;
const PASS = /^(?:pass(?:es|ed)?\b|(?:safe|good|ready|ok|okay) to merge\b|looks good\b|lgtm\b|approved?\b)/i;
const FAIL = /^(?:fail(?:s|ed)?\b|(?:do not|don['’]t) merge\b|not (?:yet|safe|ready)\b|changes (?:needed|requested)\b|blocked\b)/i;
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
  if (FAIL.test(said)) {
    const n = COUNT.exec(body.slice(0, 600))?.[1].toLowerCase();
    const problems = n === undefined ? null : /^\d/.test(n) ? Number(n) : WORDS.indexOf(n);
    return { pass: false, problems: problems || null, at };
  }
  return PASS.test(said) ? { pass: true, problems: null, at } : null;
}

const CAN_WRITE = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** The latest verdict among a pull request's comments, as GitHub gives them. */
export function latestVerdict(comments: { authorAssociation?: unknown; body?: unknown; createdAt?: unknown }[]): PrVerdict | null {
  let got: PrVerdict | null = null;
  for (const c of comments) {
    const at = Date.parse(String(c.createdAt));
    if (!CAN_WRITE.has(String(c.authorAssociation)) || typeof c.body !== "string" || !Number.isFinite(at)) continue;
    const v = verdictIn(c.body, at);
    if (v && (!got || v.at >= got.at)) got = v;
  }
  return got;
}
