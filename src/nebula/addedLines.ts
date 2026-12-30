// What the app adds to a prompt it sends for you: the line on asking a lead
// first (leadAsk.ts), the rule on Needs you reasons (needsYouWhy.ts), a lead's
// report rules (workerReport.ts), how a workspace stands (workspaceLead.ts), Codex's close verdict (closeLine.ts) and how to
// talk in a chat (chatLine.ts). The
// agent needs them; you didn't write them, so wherever your message is shown
// they're left out. Copy still gives the whole text. Pure, so its tests run
// under Node.
import { CHAT_LINE, CHAT_LINE_BEFORE } from "./chatLine.ts";
import { FLUID_PLAN_LINE } from "./fluidPlanLine.ts";
import { CLOSE_LINE } from "./closeLine.ts";
import { NEEDS_YOU_REASONS, NEEDS_YOU_REASONS_BEFORE } from "./needsYouWhy.ts";
import { WORKER_RULES } from "./workerReport.ts";
import { besideNote, LEAD_NOTE_OPENING } from "./workspaceLead.ts";

/** What askLine() writes (leadAsk.ts), whichever lead it names. */
const ASK_LINE =
  /^Before asking me a question about facts or past decisions, run `nebula ask "[^"\n]+" "<question>" --timeout \d+`(?:; for another project use `[^`\n]+`)?; if the answer starts with ASK_USER, ask me\.$/;
const RULES = [NEEDS_YOU_REASONS, NEEDS_YOU_REASONS_BEFORE, WORKER_RULES, FLUID_PLAN_LINE, CLOSE_LINE, CHAT_LINE, CHAT_LINE_BEFORE];

/** A sent message without the paragraphs the app added. One that was
 *  nothing else stays whole, so it never shows as empty. */
export function withoutAdded(text: string): string {
  let added = false;
  const kept = text.split(/\n{2,}/).flatMap((p) => {
    const para = p.trim();
    const beside = besideNote(para);
    if (beside !== null) {
      added = true;
      return beside ? [beside] : [];
    }
    const rule = RULES.find((r) => para === r || para.startsWith(`${r} `));
    if (!rule && !ASK_LINE.test(para)) return [p];
    added = true;
    // The paths of files sent with a message go at its end, so after the line.
    const after = rule ? para.slice(rule.length).trim() : "";
    return after ? [after] : [];
  });
  return added ? kept.join("\n\n").trim() || text : text;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** How each starts, to find it in a prompt kept as one line. */
const OPENINGS = ["Before asking me a question about facts or past decisions, run `nebula ask ", LEAD_NOTE_OPENING, ...RULES.map(oneLine)].map((o) => o.slice(0, 70));
/** The least of an opening that tells it from your own words. */
const MIN_CUT = 12;

/** The same for a prompt in `recent_prompts`, which nebula keeps as one line
 *  cut at 200 characters: your words come first, so they end where the first
 *  added line starts, even when the cut fell inside its opening. */
export function withoutAddedLine(text: string): string {
  const starts = OPENINGS.map((o) => text.indexOf(` ${o}`)).filter((i) => i > 0);
  if (starts.length) return text.slice(0, Math.min(...starts)).trimEnd();
  if (!text.endsWith("…")) return text;
  const cut = text.slice(0, -1);
  for (const o of OPENINGS)
    for (let n = Math.min(o.length, cut.length - 1); n >= MIN_CUT; n--) if (cut.endsWith(` ${o.slice(0, n)}`)) return cut.slice(0, -n).trimEnd();
  return text;
}
