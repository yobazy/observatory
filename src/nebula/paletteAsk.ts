// The assistant and the top lead by name, wherever you type: "open assistant"
// is their chat, "ask the assistant what's failing" goes to them, "restart
// the assistant" is a setting's. ⌘K, the pet and Quick entry all read it
// here. Pure, for its tests.
export type Helper = "assistant" | "lead";
export type PaletteAsk = { who: Helper; ask: string | null };

/** "Ask lead gen…" is about lead gen, not the top lead. */
const WHO = "(?:the\\s+|my\\s+)?(assistant|top[\\s-]+lead|all[\\s-]+projects|lead(?!\\s+(?:gen|generation|magnets?|forms?|capture|lists?|times?|pages?|designer|developer|engineer)\\b))";
const HEY = /^(?:hey|hi|ok|okay)[\s,]+assistant\b[\s,:]*([\s\S]*)$/i;
const OPEN = new RegExp(`^(?:please\\s+)?(?:open|show(?:\\s+me)?|bring\\s+up|go\\s+to)\\s+${WHO}(?:'s)?(?:\\s+chat)?[.!]?$`, "i");
const ASK = new RegExp(`^(?:(?:please|hey|ok|okay|and|also|(?:can|could|will|would)\\s+you)[\\s,]+)*(?:ask|tell|text|message)\\s+${WHO}\\b[\\s,:]*(?:to\\s+)?([\\s\\S]*)$`, "i");
/** "Assistant, what's failing": its name first. */
const NAMED = /^assistant(?=\s*[,:]|\s+(?:what|who|when|where|why|how|is|are|can|could|did|do|tell|show|check|please|fix|start|make|add|remind|open|run|find|give|merge|write|update|stop)\b)/i;
/** "Restart the assistant": Settings does that. */
const ITS_SETTINGS = /^(?:please\s+)?(?:(?:restart|move|stop|turn\s+(?:on|off))\s+(?:the\s+|my\s+)?assistant\b|turn\s+(?:the\s+|my\s+)?assistant\s+(?:on|off)\b|(?:the\s+|my\s+)?assistant\s+is\s*(?:n't|not)?\s*(?:stuck|down|off|broken|dead|hung|frozen|working|answering|responding)\b(?!\?))/i;
/** Only thanks: not worth waking anyone for, even mid-talk. */
const THANKS = /^(?:(?:ok(?:ay)?|great|cool|perfect)[\s,.!]+)?(?:(?:thanks|thank you|thx|cheers)(?:\s+(?:so much|a lot|again))?[\s,.!]*)+$/i;

export function paletteAsk(text: string): PaletteAsk | null {
  const hey = HEY.exec(text.trim());
  if (hey) return { who: "assistant", ask: hey[1].trim() || null };
  const open = OPEN.exec(text.trim());
  const m = open ?? ASK.exec(text.trim());
  return m && { who: /^assistant$/i.test(m[1]) ? "assistant" : "lead", ask: open ? null : m[2].trim() || null };
}

/** What `text` wants of one of them by name, or that it's only thanks. */
export type HelperSaid = { kind: "open" | "ask"; who: Helper } | { kind: "settings" } | { kind: "thanks" };

export function helperSaid(text: string): HelperSaid | null {
  const t = text.trim();
  if (THANKS.test(t)) return { kind: "thanks" };
  if (ITS_SETTINGS.test(t)) return { kind: "settings" };
  const said = paletteAsk(t);
  if (said) return { kind: OPEN.test(t) ? "open" : "ask", who: said.who };
  return NAMED.test(t) ? { kind: "ask", who: "assistant" } : null;
}

export const NO_THANKS = "Just thanks, so nothing is sent";
