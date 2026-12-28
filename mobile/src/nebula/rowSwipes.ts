// What swiping a thread's row does (components/SwipeRow.tsx), and what
// VoiceOver offers on it instead. Only what can be taken back or loses
// nothing: a thread at work, or one waiting on you, isn't put away by a flick.
import type { Agent } from "@shared/nebula/types";
import { threadKey } from "@shared/nebula/projectThreads";
import { waitsOnYou } from "./decisions";
import { archiveRow } from "./threadActions";
import { markRead, unarchiveThread } from "./threadSettings";

export interface RowSwipe {
  label: string;
  /** False when it stays after all. */
  run(): boolean;
}
export interface RowSwipes {
  left?: RowSwipe;
  right?: RowSwipe;
}

const AT_REST: Agent["status"][] = ["finished", "terminated", "disconnected"];

/** `whole`: every thread of the piece of work the row stands for (S161).
 *  `yours`: told as a row is about to go, so the list closes up at once. */
export function rowSwipes(hostId: string, agent: Agent, whole?: Agent[], yours?: () => void): RowSwipes {
  if (agent.archived) return { right: { label: "Unarchive", run: () => (yours?.(), void unarchiveThread(hostId, agent), true) } };
  const unread = (whole ?? [agent]).filter((t) => t.unseen && !t.archived);
  const rests = AT_REST.includes(agent.status) && !waitsOnYou(threadKey(hostId, agent.id));
  return {
    left: rests ? { label: "Archive", run: () => archiveRow(hostId, agent, whole, yours) } : undefined,
    right: unread.length && rests ? { label: "Mark read", run: () => (yours?.(), unread.forEach((t) => void markRead(hostId, t)), true) } : undefined,
  };
}

/** The same two, and the menu holding it opens, for a row's accessibilityActions. */
export function rowActions(swipes?: RowSwipes, more?: () => void) {
  const all: { label: string; run(): void }[] = [swipes?.left, swipes?.right].filter((s) => !!s).map((s) => ({ label: s.label, run: () => void s.run() }));
  if (more) all.push({ label: "Actions", run: more });
  return all.length
    ? {
        accessibilityActions: all.map((s) => ({ name: s.label, label: s.label })),
        onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => all.find((s) => s.label === e.nativeEvent.actionName)?.run(),
      }
    : null;
}
