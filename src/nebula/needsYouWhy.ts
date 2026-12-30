// Why each thing under Needs you needs you: the rule the app's own prompts
// carry, asking for the action then a dash and why only you can do it, and
// the reader's half, which finds that reason and shows it muted. Kept free
// of the app so its tests run under plain Node.

/** The rule the app's own prompts carry (leads, moment tasks, batch tasks,
 *  fixes it hands off), so each thing under Needs you says why the agent
 *  can't do it itself. The reader shows that part muted (splitReason()).
 *  `_BEFORE` is how it read until 2026-12-30, in messages sent by then. */
export const NEEDS_YOU_REASONS_BEFORE =
  'When a reply has a Needs you section, write each item there as the action, then a dash and why only I can do it, in a few words: "Sign in on pc — needs a real terminal", "Pick a name — your call".';
export const NEEDS_YOU_REASONS = `${NEEDS_YOU_REASONS_BEFORE} When nothing there needs me, write only "Nothing." and put what happens next under Details.`;

/** Whether `at` is outside code spans, emphasis, links and brackets, so a
 *  dash in `a - b`, **Sign in — now** or [docs — setup](url) doesn't split it. */
const outside = (text: string, at: number) => {
  const before = text.slice(0, at);
  const count = (re: RegExp) => (before.match(re) ?? []).length;
  return (
    count(/`/g) % 2 === 0 &&
    count(/\*\*|__/g) % 2 === 0 &&
    (before.replace(/\*\*/g, "").match(/\*/g) ?? []).length % 2 === 0 &&
    count(/\[/g) === count(/\]/g) &&
    count(/\(/g) === count(/\)/g)
  );
};

/** A Needs you item as its action and why only you can do it, when it's
 *  written that way: "Sign in on pc — needs a real terminal" (an em or en
 *  dash, or " - "), or "Merge it because CI only runs for you". The reason
 *  keeps its "because"; a dash is dropped. Null for anything else. */
export function splitReason(text: string): { action: string; reason: string } | null {
  const line = text.trim();
  if (line.includes("\n")) return null;
  const at = (re: RegExp) => {
    for (const m of line.matchAll(re)) if (outside(line, m.index!)) return m;
    return null;
  };
  const m = at(/\s*[—–]\s*|\s+-\s+/g) ?? at(/\s+(?=because\s)/gi);
  if (!m) return null;
  const action = line.slice(0, m.index).trim();
  const reason = line.slice(m.index! + m[0].length).trim();
  // Words on both sides: not a dash that opens or closes the line.
  if (!/\w/.test(action) || !/\w/.test(reason)) return null;
  return { action, reason };
}

/** An item with its reason marked for the reader: the action, then the
 *  reason in a muted span (its dash kept, so it still reads when copied). */
export function withReason(text: string): string {
  const r = splitReason(text);
  if (!r) return text;
  const dash = /^because\s/i.test(r.reason) ? "" : "— ";
  return `${r.action} <span class="rd-why">${dash}${r.reason}</span>`;
}

/** The note under Needs you with each item's reason marked: its list items,
 *  or the note itself when it's one line. Code, headings and lead-in lines
 *  stay as written. */
export function markReasons(md: string): string {
  const lines = md.split("\n");
  const lone = lines.filter((l) => l.trim()).length === 1;
  let fenced = false;
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      else if (fenced) return line;
      else {
        const item = /^(\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)(.+)$/.exec(line);
        if (item) return item[1] + withReason(item[2]);
        if (lone && !/:\s*$/.test(line) && !/^\s*(#|>|\|)/.test(line)) return withReason(line);
      }
      return line;
    })
    .join("\n");
}
