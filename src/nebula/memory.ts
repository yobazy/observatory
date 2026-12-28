import { stripHidden } from "./hiddenChars.ts";
import type { Kept } from "./keptStore";

export interface MemoryItem {
  kind: "Thread" | "Passage" | "Decision" | "Dispatch" | "Note" | "File" | "Conversation";
  title: string;
  agent?: string;
  text: string;
  at: number;
  clip?: Pick<Kept, "entry" | "fingerprint" | "sourceAt">;
  query?: string;
}

export function memoryFilter(input: string, now: number) {
  const words = input.toLowerCase().replace(/[?!.]+$/, "").trim();
  const day = words.match(/\b(yesterday|today|last week|this week)\b/)?.[1];
  const period = words.match(/\b(morning|afternoon|evening|night)\b/)?.[1];
  const min = new Date(now);
  min.setHours(0, 0, 0, 0);
  const week = day?.includes("week");
  if (week) min.setDate(min.getDate() - (min.getDay() + 6) % 7 - (day === "last week" ? 7 : 0));
  if (day === "yesterday") min.setDate(min.getDate() - 1);
  const max = new Date(min);
  max.setDate(min.getDate() + (week ? 7 : 1));
  const terms = words.replace(/^(?:where (?:did|was|were)|show me|search for|find|recall|remember|resume)\b/, "")
    .replace(/\b(?:that|this|the|from|about|we|i|issue|conversation|thread|in|on)\b/g, " ")
    .replace(/\b(yesterday|today|last week|week|morning|afternoon|evening|night)\b/g, " ")
    .split(/\s+/).filter(Boolean);
  return {
    query: terms.join(" "),
    match(item: MemoryItem) {
      if (day && (item.at < min.getTime() || item.at >= max.getTime())) return false;
      const h = new Date(item.at).getHours();
      if (period && period !== (h < 5 ? "night" : h < 12 ? "morning" : h < 18 ? "afternoon" : h < 22 ? "evening" : "night")) return false;
      const content = [item.kind, item.title, item.text].join(" ").toLowerCase();
      return terms.every(term => content.includes(term));
    },
  };
}

export const reference = (item: MemoryItem) => [item.kind, item.agent, item.title, item.at, item.text].join("\n");

export function handoff(items: MemoryItem[]) {
  return stripHidden(items.map(x => {
    const source = [x.kind, x.title, new Date(x.at).toLocaleString()].join(" · ");
    return [source, x.text].filter(Boolean).join("\n").split("\n").map(line => "> " + line).join("\n");
  }).join("\n\n")).text;
}

export function readCollection(raw: string | null): MemoryItem[] {
  try {
    const data = JSON.parse(raw ?? "[]");
    return Array.isArray(data) ? data.filter(x => x && typeof x.kind === "string" && typeof x.title === "string"
      && typeof x.text === "string" && Number.isFinite(x.at) && (!x.agent || typeof x.agent === "string")) : [];
  } catch { return []; }
}
