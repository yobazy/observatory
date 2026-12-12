// Where a machine's thread, terminal, changes and files open (S75): every
// such screen is for one machine, named in its route, since thread ids only
// mean something on their own machine.
import { useLocalSearchParams } from "expo-router";

export const threadHref = (hostId: string, id: string) => ({ pathname: "/thread/[id]", params: { id, host: hostId } }) as const;
export const terminalHref = (hostId: string, id: string, kind?: "terminal") =>
  ({ pathname: "/terminal/[id]", params: kind ? { id, host: hostId, kind } : { id, host: hostId } }) as const;
export const changesHref = (hostId: string, id: string) => ({ pathname: "/changes/[id]", params: { id, host: hostId } }) as const;
export const filesHref = (hostId: string, id: string, dir?: string) =>
  ({ pathname: "/files/[id]", params: dir ? { id, host: hostId, dir } : { id, host: hostId } }) as const;
export const fileHref = (hostId: string, id: string, path: string) => ({ pathname: "/file", params: { id, host: hostId, path } }) as const;

/** The machine the screen is for, from its route. */
export function useHostId(): string {
  const { host } = useLocalSearchParams<{ host?: string }>();
  return host ?? "";
}
