// The assistant and the top lead by name in ⌘K: "open assistant" is their
// chat, "ask the assistant what's failing" goes to them. Pure, for its tests.
export type PaletteAsk = { who: "assistant" | "lead"; ask: string | null };

const WHO = "(?:the\\s+|my\\s+)?(assistant|top\\s+lead|all\\s+projects|lead)";
const HEY = /^(?:hey|hi|ok|okay)[\s,]+assistant\b[\s,:]*([\s\S]*)$/i;
const OPEN = new RegExp(`^(?:open|show(?:\\s+me)?|bring\\s+up|go\\s+to)\\s+${WHO}(?:'s)?(?:\\s+chat)?[.!]?$`, "i");
const ASK = new RegExp(`^(?:(?:please|hey|(?:can|could|will|would)\\s+you)[\\s,]+)*(?:ask|tell|text|message)\\s+${WHO}\\b[\\s,:]*(?:to\\s+)?([\\s\\S]*)$`, "i");

export function paletteAsk(text: string): PaletteAsk | null {
  const hey = HEY.exec(text.trim());
  if (hey) return { who: "assistant", ask: hey[1].trim() || null };
  const open = OPEN.exec(text.trim());
  const m = open ?? ASK.exec(text.trim());
  return m && { who: /^assistant$/i.test(m[1]) ? "assistant" : "lead", ask: open ? null : m[2].trim() || null };
}

/** Whose chat `text` asks to open, if it does. */
export const opensChat = (text: string): PaletteAsk["who"] | null => (OPEN.test(text.trim()) ? paletteAsk(text)!.who : null);

/** "Ask the top lead what to do next", "tell the lead 1 A". */
export const TO_LEAD = /^(?:hey\s+|please\s+)?(?:ask|tell|text)\s+(?:the\s+|my\s+)?(?:top\s+lead\b|all[\s-]projects\b|lead(?=\s+(?:to|what|how|if|why|about|that|when|yes|no|\d|(?:one|two|three)\s+[a-z]\b)|[\s.,:]*$))/i;
