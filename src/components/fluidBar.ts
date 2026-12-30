// The workspace bar over a Fluid thread has room for the work's own controls
// (FluidRoom.tsx), which are drawn a long way under it: this is the place in
// the bar they go to. With no bar, they keep a row of their own.
import { useSyncExternalStore } from "react";

let place: HTMLElement | null = null;
const listeners = new Set<() => void>();
const listen = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export function setBarPlace(el: HTMLElement | null) {
  place = el;
  listeners.forEach((fn) => fn());
}
export const useBarPlace = () => useSyncExternalStore(listen, () => place);
