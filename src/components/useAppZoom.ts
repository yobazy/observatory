// The app's zoom (appZoom.ts) for what is laid out by it, drawn again as it changes.
import { useSyncExternalStore } from "react";
import { appZoom, onAppZoom } from "../nebula/appZoom";

export const useAppZoom = (): number => useSyncExternalStore(onAppZoom, appZoom);
