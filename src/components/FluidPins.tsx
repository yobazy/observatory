import { createContext, useContext, useRef, type ReactNode } from "react";
import type { Entry } from "../nebula/transcript";

type Pin = (e: Entry, idea?: boolean) => void;
const Pins = createContext<{ current: Pin | null } | null>(null);
export const usePins = () => useContext(Pins);
export function FluidPins({ enabled, children }: { enabled?: boolean; children: ReactNode }) {
  const pin = useRef<Pin | null>(null);
  return <Pins.Provider value={enabled ? pin : null}>{children}</Pins.Provider>;
}
