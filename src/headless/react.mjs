// React for the lead rules without a window: their hooks are mounted once, at
// the top level (leads.ts), so an effect runs at once and stays, and what a
// store holds is read as it is. Everything else is React's own, for the
// components their modules bring along and nothing draws.
import React from "real-react";
export * from "real-react";
export default React;
export const useEffect = (f) => void f();
export const useSyncExternalStore = (_, read) => read();
