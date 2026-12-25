// Decisions you answered, kept in localStorage for the Decisions panel's
// Resolved (InboxRail.tsx). Both places that send answers record here:
// Decisions (Inbox.tsx) and a thread's Read view (reader/useSend.ts).
import { useEffect, useState } from "react";
import { answeredList, readResolved, resolvedSince, type Answering, type Resolved } from "./resolvedDecisions";
import type { Answer } from "./inboxAnswers";
import { onOtherWindow } from "./ownStorage";

const RESOLVED_KEY = "observatory.decisions.resolved";
let resolved: Resolved[] | null = null;
const listeners = new Set<() => void>();

// Answered in another window (a thread's own): read it again.
onOtherWindow(RESOLVED_KEY, () => {
  resolved = null;
  listeners.forEach((l) => l());
});

function stored(): Resolved[] {
  if (resolved === null)
    try {
      resolved = readResolved(localStorage.getItem(RESOLVED_KEY));
    } catch {
      resolved = [];
    }
  return resolved;
}

/** An answer sent to `t`: what it asked and what you said. */
export function recordResolved(t: Answering, answer: Answer | null) {
  const now = Date.now();
  resolved = answeredList(stored(), t, answer, now);
  try {
    localStorage.setItem(RESOLVED_KEY, JSON.stringify(resolved));
  } catch {
    // Kept for this visit only.
  }
  listeners.forEach((l) => l());
}

/** What's answered in the last day, newest first, kept current. */
export function useResolved(): Resolved[] {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return resolvedSince(stored(), Date.now());
}
