// Where a notification's tap goes. The machine sends (apns.rs) `aps` with
// the category THREAD_NEEDS_YOU when a thread waits on you, and beside it
// `thread` (the agent id), `link` (`/?thread=<id>`) and `machine` (its
// `--name`); a check-in or the morning brief (S98) has `open` instead. iOS
// hands that back as the notification's userInfo. Pure, so its tests run
// under Node.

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

/** The tab a note about no one thread opens (S98): a check-in opens
 *  Tasks, the morning brief Chat. Null for anything else. */
export function screenOf(...sources: (Record<string, unknown> | null | undefined)[]): "tasks" | "chat" | null {
  for (const s of sources) {
    const open = s ? str(s.open) : null;
    if (open === "tasks" || open === "chat") return open;
  }
  return null;
}

function threadInLink(link: string | null): string | null {
  if (!link) return null;
  const q = link.indexOf("?");
  if (q < 0) return null;
  return str(new URLSearchParams(link.slice(q + 1)).get("thread"));
}

/** The paired host a notification (or a link) came from: the one whose
 *  machine name matches, else the only one paired; null when it can't be
 *  told (S75: there's no "current machine" to fall back on). */
export function hostFor<H extends { id: string; machine?: string | null; name: string }>(hosts: H[], machine: string | null): H | null {
  if (machine) {
    const m = machine.toLowerCase();
    const found = hosts.find((h) => (h.machine ?? h.name).toLowerCase() === m) ?? hosts.find((h) => h.name.toLowerCase() === m);
    if (found) return found;
  }
  return hosts.length === 1 ? hosts[0] : null;
}

type Known = { world: { loaded: boolean; agents: Record<string, { archived: boolean; status: string }> } };

/** Where a thread link without a machine we can tell goes: the machine
 *  named, else the one machine that has a thread with that id; "wait" while
 *  a machine that might have it hasn't sent its world yet; null when none
 *  has it (Home, with a toast). */
export function machineWith<H extends { id: string; machine?: string | null; name: string }>(
  hosts: H[],
  live: Record<string, Known | undefined>,
  thread: string,
  machine: string | null,
): H | "wait" | null {
  const named = hostFor(hosts, machine);
  if (named) return named;
  const having = hosts.filter((h) => live[h.id]?.world.agents[thread]);
  if (having.length === 1) return having[0];
  if (having.length > 1) return null;
  return hosts.some((h) => !live[h.id]?.world.loaded) ? "wait" : null;
}

/** The app's badge: what needs you, summed across the machines. */
export function badgeCount(live: Record<string, Known | undefined>): number {
  let n = 0;
  for (const l of Object.values(live)) if (l?.world.loaded) for (const a of Object.values(l.world.agents)) if (!a.archived && a.status === "needs_feedback") n++;
  return n;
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
