// Whether Fluid's board is pulled up over the open thread (FluidPull.tsx).
import { useSyncExternalStore } from "react";
import { getState, setState } from "../nebula/store";

let up = false;
/** A thread is open that it can come up over. */
let able = false;
const listeners = new Set<() => void>();
const listen = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
function put(next: boolean) {
  if (up === next) return;
  up = next;
  listeners.forEach((fn) => fn());
}
export const useBoardUp = () => useSyncExternalStore(listen, () => up);
export const lowerBoard = () => put(false);
/** Up over the open thread, from a page over it too; or down again. */
export function toggleBoard() {
  if (!able) return;
  const over = getState().view !== "sessions";
  if (over) setState({ view: "sessions" });
  put(over || !up);
}
export function boardAble(on: boolean) {
  able = on;
  if (!on) lowerBoard();
}
export const canPull = () => able;
