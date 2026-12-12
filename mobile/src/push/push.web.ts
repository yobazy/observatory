// The web build (dev only) has no Apple notifications. `?pushOffer` shows
// the home's offer card anyway, to look at it.
import type { Host } from "@/api/hosts";

export const startPush = () => {};
export function setShownThread(_id: string | null) {}
export const shouldOffer = async () => typeof location !== "undefined" && location.search.includes("pushOffer");
export const declineOffer = async () => {};
export const enablePush = async (_host: Host) => "Notifications are only on the iPhone.";
export const disablePush = async (_host: Host) => {};
