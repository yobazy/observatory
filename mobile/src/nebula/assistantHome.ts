// Settings › Assistant's rows, worked out: the machine the assistant lives
// on, one that's away included, and how it's doing there, as the Mac says it.
import { assistantLine, type AssistantStatus } from "@shared/nebula/assistantStatus";
import { modelName } from "@shared/nebula/composerStrip";
import type { AgentStatus } from "@shared/nebula/types";

type Statuses = Record<string, AssistantStatus | null | undefined>;

/** The machine that says it runs it. One that's away and said so before may
 *  have been told otherwise since, so one that's up comes first. */
export const saysOn = <H extends { id: string }>(hosts: readonly H[], statuses: Statuses, up: (hostId: string) => boolean): H | undefined =>
  hosts.find((h) => up(h.id) && statuses[h.id]?.on) ?? hosts.find((h) => statuses[h.id]?.on);

/** The machine it lives on. One that's away can't say so itself: the others
 *  know its name, else it would read as Off. */
export function homeOf<H extends { id: string; name: string }>(hosts: readonly H[], statuses: Statuses, up: (hostId: string) => boolean): H | null {
  const says = saysOn(hosts, statuses, up);
  if (says) return says;
  const names = hosts.flatMap((h) => (up(h.id) && statuses[h.id]?.home ? [statuses[h.id]!.home!.toLowerCase()] : []));
  // Not heard from yet: null is a server too old to know of it.
  return hosts.find((h) => (up(h.id) ? statuses[h.id] === undefined : !statuses[h.id]) && names.includes(h.name.toLowerCase())) ?? null;
}

/** How it's doing at its home, in a line; `bad` when it can't answer. */
export function homeLine(o: { name: string; up: boolean; thread: { status: AgentStatus; model?: string | null } | null; status: AssistantStatus | null | undefined }): { text: string; bad: boolean } {
  const { text, tone } = assistantLine({ thread: o.thread?.status ?? null, away: o.up ? null : o.name, status: o.status });
  return { text: tone === "ok" && o.thread?.model ? `${text} · ${modelName(o.thread.model)}` : text, bad: tone === "bad" };
}
