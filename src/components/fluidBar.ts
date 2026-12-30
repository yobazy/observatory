// Places the work in Fluid puts its controls, though it's drawn a long way
// from them: the bar over the thread (FluidRoom.tsx), which has room for the
// work's own, and the chat, over its reply box (FluidCompare.tsx). With no
// such place, they keep a row of their own.
import { useSyncExternalStore } from "react";

function place() {
  let at: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  const listen = (fn: () => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  };
  const set = (el: HTMLElement | null) => {
    at = el;
    listeners.forEach((fn) => fn());
  };
  return { set, use: () => useSyncExternalStore(listen, () => at) };
}
export const { set: setBarPlace, use: useBarPlace } = place();
export const { set: setChatPlace, use: useChatPlace } = place();
