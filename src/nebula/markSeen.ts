// Tells nebula you've looked at a thread, so it stops counting as unread.
// Nobody waits on it: with its machine out of reach the mark is let go, and
// whatever shows the thread sends it again once the machine is back (the
// store's epoch moves on).
import { send } from "./client";

export function markSeen(id: string) {
  void send("MarkAgentSeen", { id }).catch(() => {});
}
