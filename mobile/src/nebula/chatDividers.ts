// Where a chat shows the time (S105): before what you said or a reply, when
// 30 minutes or a new day have passed since the one before, as the
// desktop's Read view does (S101, chatTime.ts). Steps, thinking, summaries,
// a lead's event lines, tasks and asks don't count.
import { dividers } from "@shared/nebula/chatTime";
import type { Entry } from "@shared/nebula/transcript";
import type { ChatItem } from "@shared/nebula/projectChat";

/** In a thread's reader: each divider's label, by the entry's `n` it goes before. */
export function entryDividers(entries: Entry[], now = Date.now(), locale?: string, hour12?: boolean): Map<number, string> {
  return dividers(
    entries.flatMap((e) => (e.kind === "you" || e.kind === "claude" ? [{ key: e.n, at: e.at }] : [])),
    now,
    locale,
    hour12,
  );
}

/** In a lead's chat: each divider's label, by the item's key it goes before. */
export function chatDividers(items: ChatItem[], now = Date.now(), locale?: string, hour12?: boolean): Map<string, string> {
  return dividers(
    items.flatMap((it) => (it.kind === "me" || it.kind === "pet" ? [{ key: it.key, at: it.at }] : [])),
    now,
    locale,
    hour12,
  );
}
