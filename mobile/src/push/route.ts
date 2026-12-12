// Where a notification's tap goes. The machine sends (apns.rs) `aps` with
// the category THREAD_NEEDS_YOU when a thread waits on you, and beside it
// `thread` (the agent id), `link` (`/?thread=<id>`) and `machine` (its
// `--name`). iOS hands that back as the notification's userInfo. Pure, so
// its tests run under Node.

export const NEEDS_YOU_CATEGORY = "THREAD_NEEDS_YOU";
export const OPEN_ACTION = "OPEN";
export const REPLY_ACTION = "REPLY";

export interface Target {
  thread: string;
  /** The machine's name, to pick the paired host it came from. */
  machine: string | null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The thread a notification is about: `thread`, else the one in `link`;
 *  null for a note about no thread (the test buzz). Looks in the content's
 *  data and in the raw payload, where iOS may put remote keys. */
export function targetOf(...sources: (Record<string, unknown> | null | undefined)[]): Target | null {
  for (const s of sources) {
    if (!s) continue;
    const machine = str(s.machine);
    const thread = str(s.thread) ?? threadInLink(str(s.link));
    if (thread) return { thread, machine };
  }
  return null;
}

function threadInLink(link: string | null): string | null {
  if (!link) return null;
  const q = link.indexOf("?");
  if (q < 0) return null;
  return str(new URLSearchParams(link.slice(q + 1)).get("thread"));
}

/** The paired host a notification came from: the one whose machine name
 *  matches, else the current one. */
export function hostFor<H extends { id: string; machine?: string | null; name: string }>(
  hosts: H[],
  machine: string | null,
  current: H | null,
): H | null {
  if (machine) {
    const m = machine.toLowerCase();
    const found = hosts.find((h) => (h.machine ?? h.name).toLowerCase() === m);
    if (found) return found;
  }
  return current ?? hosts[0] ?? null;
}

/** What a response asks for: open the thread, or send the typed reply. */
export type Intent = { kind: "open"; target: Target } | { kind: "reply"; target: Target; text: string };

export function intentOf(actionIdentifier: string, userText: string | undefined, target: Target | null): Intent | null {
  if (!target) return null;
  if (actionIdentifier === REPLY_ACTION) {
    const text = (userText ?? "").trim();
    return text ? { kind: "reply", target, text } : { kind: "open", target };
  }
  return { kind: "open", target };
}
