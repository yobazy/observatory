// Recognise only complete local instructions. Never infer a permission from
// a router's text, a quoted reply or an unrecognised fragment of a sentence.
import type { PlanTask } from "./router";
import type { Policy } from "./dispatchPolicy";

const delay = /^(?:in|by) (\d{1,3}) (minutes?|hours?|days?)$/;
const clock = /^(today|tomorrow|tonight)?\s*(?:at )?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?$/;
const clean = (s: string) => s.toLowerCase().trim().replace(/[.!]+$/, "").replace(/^(?:please )?(?:run |start |schedule |delay |move )?(?:them |these |everything |all tasks |it )?/, "");

function start(value: string, now: number) {
  const wait = value.match(delay);
  if (wait) return now + Number(wait[1]) * (wait[2].startsWith("hour") ? 60 : wait[2].startsWith("day") ? 1440 : 1) * 60_000;
  const parts = (value === "tomorrow" ? "tomorrow at 9" : value === "tonight" ? "tonight at 19" : value).match(clock);
  if (!parts || (!parts[1] && !parts[4] && !value.includes(":") && !value.startsWith("at "))) return;
  let h = Number(parts[2]);
  if (h > 23 || (parts[4] && (!h || h > 12))) return;
  if (parts[4]) h = h % 12 + (parts[4] === "pm" ? 12 : 0);
  else if (parts[1] === "tonight" && h < 12) h += 12;
  const d = new Date(now);
  if (parts[1] === "tomorrow") d.setDate(d.getDate() + 1);
  d.setHours(h, Number(parts[3] ?? 0), 0, 0);
  if (!parts[1] && d.getTime() <= now) d.setDate(d.getDate() + 1);
  if (d.getTime() > now && d.getHours() === h) return d.getTime();
}

export function chatIntent(text: string) {
  const value = text.trim();
  if (/^(?:find|recall|remember|resume|where (?:did|was|were)|search for|show me that)\b/i.test(value)) return "Memory";
  if (/^(?:what needs me|who(?:'s| is) waiting|show (?:me )?(?:questions|blockers)|any questions)\b/i.test(value)) return "Needs you";
  if (/^(?:schedule|plan|queue)\b/i.test(value) || /(?:^|\n)(?:run (?:in order|tonight|tomorrow)|keep \d+%|task \d+ after|schedule:)/i.test(value)) return "Plan";
}

// Split the user's draft *before* routing so it can be reviewed and corrected.
export function planDraft(value: string) {
  const last = value.match(/\n(?:schedule:\s*|(?=(?:run (?:in order|tonight|tomorrow)|keep \d+%|task \d+ after)))([^\n]+)$/i);
  if (last) return { words: value.slice(0, last.index), when: last[1] };
  const one = value.match(/^(?:schedule|queue|run) (.+?) (tomorrow(?: at [\d:]+\s*(?:am|pm)?)?|tonight|in \d+ (?:minutes?|hours?|days?))\.?$/i);
  return one ? { words: one[1], when: one[2] } : { words: value, when: "" };
}

type Result = { tasks: PlanTask[]; summary: string } | { error: string };
export function revise(tasks: PlanTask[], words: string, now: number, remote: (id: string) => boolean): Result {
  let rows = tasks;
  const summary: string[] = [];
  for (const raw of words.trim().split(/\s*(?:[,;\n]|\band\b|\.\s+)\s*/i).filter(Boolean)) {
    const instruction = clean(raw);
    const numbered = instruction.match(/^task (\d+)\s+(?:to )?(.+)$/);
    const index = numbered ? Number(numbered[1]) - 1 : null;
    if (index !== null && !rows[index]) return { error: "No task " + numbered![1] + " in this plan." };
    const phrase = numbered ? clean(numbered[2]) : instruction;
    const reserve = phrase.match(/^(?:keep|leave|reserve) (\d{1,2})%(?: of (claude|codex))?(?: free| left)?$/);
    const use = phrase.match(/^(?:use|with|on) (claude|codex|either|learned models|best model)$/);
    const after = phrase.match(/^after (?:task )?(\d+)( merges)?$/);
    const time = start(phrase, now);
    let patch: Policy;
    const chain = /^(?:in order|one at a time|in sequence)( after merge)?$/.test(phrase);
    if (chain && index === null && rows.length > 1) patch = {};
    else if (after && index !== null && Number(after[1]) > 0 && Number(after[1]) <= index)
      patch = { after: rows[Number(after[1]) - 1].id, verified: !!after[2] };
    else if (time) patch = { startAt: time };
    else if (phrase === "as soon as possible") patch = { startAt: undefined };
    else if (phrase === "first" || phrase === "in the background") patch = { priority: phrase === "first" ? "first" : "background" };
    else if (phrase === "only while here") patch = { independent: false };
    else if (phrase === "wait for builds") patch = { heavy: true };
    else if (use) patch = { provider: use[1] === "claude" || use[1] === "codex" ? use[1] : "either", learn: use[1].includes("model") };
    else if (reserve) patch = { reserve: Number(reserve[1]) };
    else return { error: "Couldn't apply “" + raw + "”. Use the examples or edit Schedule on each task." };
    for (let i = 0; i < rows.length; i++) {
      if ((index !== null && i !== index) || (chain && i === 0)) continue;
      const t = rows[i];
      const p = { ...t.policy, ...patch };
      if (chain) Object.assign(p, { after: rows[i - 1].id, verified: phrase.endsWith("merge") });
      if (reserve) {
        if (reserve[2]) { p.provider = reserve[2] === "claude" ? "claude" : "codex"; p.learn = false; }
        p.provider ??= "either";
      }
      if ((reserve || use) && (t.target !== "project" || !t.projectId || remote(t.projectId) || t.mode === "existing_chat" || p.provider === "open_code" || p.provider === "pi"))
        return { error: "Task " + (i + 1) + " needs a new local project thread for plan routing. Pick one or specify a different task." };
      rows = rows.map((row, n) => n === i ? { ...row, policy: p } : row);
    }
    summary.push((index === null ? "" : "Task " + (index + 1) + " · ") + (time ? new Date(time).toLocaleString() : phrase));
  }
  return summary.length ? { tasks: rows, summary: summary.join(" · ") } : { error: "Enter a schedule change." };
}

// The router may group or reorder a list. In chat, preserve the numbering
// used by the speaker. Ambiguous mappings must be routed by the user.
export function chatRows(items: { id: string; text: string }[], routes: PlanTask[]): PlanTask[] {
  return items.map((item, i) => {
    const candidates = routes.filter(t => t.sourceItemIds.includes(item.id));
    const source = candidates.length === 1 ? candidates[0] : undefined;
    const row: PlanTask = source ?? { id: "", text: "", sourceItemIds: [], target: "project", needsChoice: true,
      choiceNote: "Choose a destination for this line.", confidence: 0, planCheckpoint: true };
    return { ...row, id: "t" + (i + 1), sourceItemIds: [item.id], text: item.text };
  });
}
