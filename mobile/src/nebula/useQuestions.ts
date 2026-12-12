// Each waiting thread's question, read off its screen now and then, as the
// web phone's Waiting tab does: what it asks about and the question when
// there's a picker, else its last line.
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { findQuestion, lastRows } from "@shared/nebula/question";
import { readScreen } from "./screen";

const EVERY_MS = 6_000;

/** The line to show under a waiting thread, from its screen. */
export function whyLine(lines: string[]): string {
  const q = findQuestion(lines);
  const text = q ? [...(q.detail ?? []).filter((l) => l.trim()), q.prompt].filter(Boolean).join(" · ") : (lastRows(lines, 1)[0] ?? "");
  return text.replace(/\s+/g, " ").trim();
}

export function useQuestions(agents: Agent[]): Record<string, string> {
  const [out, setOut] = useState<Record<string, string>>({});
  const ids = agents.map((a) => `${a.id}:${a.alive}`).join(",");
  const latest = useRef(agents);
  latest.current = agents;
  useEffect(() => {
    if (!ids) return setOut({});
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    const read = async () => {
      const next: Record<string, string> = {};
      if (AppState.currentState === "active")
        for (const a of latest.current) {
          const lines = await readScreen(a).catch(() => null);
          const why = lines && whyLine(lines);
          if (why) next[a.id] = why;
        }
      if (!live) return;
      setOut(next);
      t = setTimeout(read, EVERY_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ids]);
  return out;
}
