// The web build (dev only) has no Apple notifications. `?pushOffer` shows
// the home's offer card anyway, to look at it.
import type { Host } from "@/api/hosts";

export const startPush = () => {};
let shown: string | null = null;
export function setShownThread(id: string | null) {
  shown = id;
}
export function clearShownThread(id: string) {
  if (shown === id) shown = null;
}
export const currentThread = () => shown;
export const shouldOffer = async () => typeof location !== "undefined" && location.search.includes("pushOffer");
export const declineOffer = async () => {};
export const enablePush = async (_host: Host) => "Notifications are only on the iPhone.";
export const disablePush = async (_host: Host) => {};
