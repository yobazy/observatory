// How a machine that isn't connected is said: on its way in when the app has
// only just opened, and out of reach once a try has failed.
import type { HubLink } from "./remote.ts";

export const isConnecting = (hub: Pick<HubLink, "state"> | undefined) => !hub || hub.state === "connecting";
export const notHere = (machine: string, hub: Pick<HubLink, "state"> | undefined) => (isConnecting(hub) ? `Connecting to ${machine}…` : `${machine} can't be reached`);
