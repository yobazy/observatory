// The assistant and the top lead by name in ⌘K: "open assistant" is their
// chat, "ask the assistant what's failing" goes to them. Pure, for its tests.
export type PaletteAsk = { who: "assistant" | "lead"; ask: string | null };

const WHO = "(?:the\\s+|my\\s+)?(assistant|top\\s+lead|all\\s+projects)";
const OPEN = new RegExp(`^(?:open|show|go\\s+to)\\s+${WHO}(?:'s)?(?:\\s+chat)?[.!]?$`, "i");
const ASK = new RegExp(`^(?:please\\s+)?(?:ask|tell)\\s+${WHO}\\b[\\s,:]*(?:to\\s+)?([\\s\\S]*)$`, "i");

export function paletteAsk(text: string): PaletteAsk | null {
  const open = OPEN.exec(text.trim());
  const m = open ?? ASK.exec(text.trim());
  return m && { who: /^assistant$/i.test(m[1]) ? "assistant" : "lead", ask: open ? null : m[2].trim() || null };
}
