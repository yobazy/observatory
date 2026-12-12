// The quiet connections (S69): one socket to each paired machine other than
// the current one, so the phone knows every machine's projects without
// switching. Each sends `connect` and keeps the world from its events
// (projects, checkouts, threads); it never attaches a terminal, reads a
// transcript or polls. The sockets themselves are the shared Fleet
// (src/hub/fleet.ts): HubSocket's backoff, closed when a machine is removed
// or becomes the current one (the main socket has it then), and all of them
// closed while the app is in the background.
import type { Host } from "@/api/hosts";
import { Fleet, isOnline, type FleetSocket, type Live } from "@shared/hub/fleet";

/** What the phone knows of a machine it isn't on. */
export type Remote = Live;

/** The part of HubSocket this uses. */
export type QuietSocket = FleetSocket;

export const remoteOnline = (r: Remote | undefined) => isOnline(r);

export class Quiet {
  private fleet: Fleet<Host>;

  constructor(make: (host: Host) => QuietSocket, onChange: (remotes: Record<string, Remote>) => void) {
    this.fleet = new Fleet<Host>({ make, onChange });
  }

  /** Match the machines: a socket for each but `currentId`, none for the rest. */
  sync(hosts: Host[], currentId: string | null) {
    this.fleet.sync(hosts.filter((h) => h.id !== currentId));
  }

  pause = () => this.fleet.pause();
  resume = () => this.fleet.resume();
  stopAll = () => this.fleet.stopAll();

  /** Ask one of the other machines (its project's origin). */
  invoke<T>(hostId: string, cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.fleet.invoke<T>(hostId, cmd, args);
  }
}
