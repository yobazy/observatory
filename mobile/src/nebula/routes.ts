// Where a machine's thread, terminal, changes and files open (S75): under
// `/h/<host id>/…`, since a thread id only means something on its own
// machine. They sit on the root stack, above the tabs, so the tab bar hides
// there. `/thread/<id>` (an old link) finds the machine (app/thread/[id].tsx).
import { useLocalSearchParams } from "expo-router";

export const threadHref = (hostId: string, id: string) => ({ pathname: "/h/[host]/thread/[id]", params: { host: hostId, id } }) as const;
export const terminalHref = (hostId: string, id: string, kind?: "terminal") =>
  ({ pathname: "/h/[host]/terminal/[id]", params: kind ? { host: hostId, id, kind } : { host: hostId, id } }) as const;
export const changesHref = (hostId: string, id: string) => ({ pathname: "/h/[host]/changes/[id]", params: { host: hostId, id } }) as const;
export const filesHref = (hostId: string, id: string, dir?: string) =>
  ({ pathname: "/h/[host]/files/[id]", params: dir ? { host: hostId, id, dir } : { host: hostId, id } }) as const;
export const fileHref = (hostId: string, id: string, path: string) => ({ pathname: "/h/[host]/file", params: { host: hostId, id, path } }) as const;

/** A project's settings page (S95), on the machine given, else its first reached. */
export function projectSettingsHref(g: { key: string; locations: { hostId: string; online: boolean }[] }, hostId?: string) {
  const at = g.locations.find((l) => l.hostId === hostId) ?? g.locations.find((l) => l.online) ?? g.locations[0];
  return { pathname: "/project-settings", params: { key: g.key, host: at?.hostId ?? "" } } as const;
}

/** A project as a channel (S97): its chat, tasks and notes, by its group's key. */
export const channelHref = (key: string, tab?: "chat" | "tasks" | "notes") => ({ pathname: "/channel", params: tab ? { key, tab } : { key } }) as const;
/** The chat of one lead of it (`hostId/agentId`), when it has one on more than one machine. */
export const leadChatHref = (key: string, lead: string) => ({ pathname: "/channel", params: { key, tab: "chat", lead } }) as const;

/** The machine the screen is for, from its route. */
export function useHostId(): string {
  const { host } = useLocalSearchParams<{ host?: string }>();
  return host ?? "";
}

/** A file to preview full screen (S81): `thread` is the one it came from
 *  (who comments go to, and whose files the strip shows); `rev` what Before
 *  compares with (HEAD when none). */
export const previewHref = (hostId: string, path: string, thread?: string, rev?: string) =>
  ({
    pathname: "/h/[host]/preview",
    params: { host: hostId, path, ...(thread ? { thread } : {}), ...(rev ? { rev } : {}) },
  }) as const;
