// A thought is local to a workspace. Holding it never creates a task, sends
// a message, loads a URL or starts an agent. Keep the excerpt the user chose
// and a pointer back to the version they were looking at.
export type Thought = {
  id: string;
  scope: string;
  from: string;
  session: string;
  title: string;
  text: string;
  context: string;
  work: string;
  entry?: number;
  at: number;
  picture?: string;
};

export const scopeOf = (thread: string, workspace?: string) => workspace ? "workspace:" + workspace : "thread:" + thread;

export function readThoughts(raw: string | null): Thought[] {
  try {
    const data = JSON.parse(raw ?? "[]");
    if (!Array.isArray(data)) return [];
    return data.filter((v) => v && typeof v === "object" && typeof v.at === "number" &&
      ["id", "scope", "from", "session", "title", "text", "context", "work"].every((k) => typeof v[k] === "string") &&
      (v.picture === undefined || typeof v.picture === "string") && v.id && v.scope && v.text.trim() && (v.entry === undefined || Number.isSafeInteger(v.entry)));
  } catch {
    return [];
  }
}

export function thoughtTitle(text: string) {
  return text.trim().split("\n")[0].replace(/^[-#>*\s]+/, "").replace(/[*_`]/g, "").slice(0, 76) || "Idea";
}

export function together(ideas: Thought[]) {
  return ideas.map((i, n) =>
    (ideas.length > 1 ? String.fromCharCode(65 + n) + " · " : "") + i.title +
    (i.context ? " (" + i.context + ")" : "") + "\n> " + i.text.replaceAll("\n", "\n> ")).join("\n\n");
}
