// What only the main window has: its dialogs, New task's box and the list.
// Anything can ask for one; asked for in a thread's window, it opens in the
// main one (threadWindows.ts passes it over). Free of the app.
import { OWN_THREAD } from "./ownThread.ts";

/** `what` names a mainOnly, `args` are what it was called with. */
export interface MainAsk {
  what: string;
  args: unknown[];
  /** Done without bringing the main window forward. */
  quiet?: boolean;
}

const doers = new Map<string, (args: unknown[]) => void>();
let pass: (ask: MainAsk) => void = () => {};

/** How a thread's window passes one over. */
export const passAsksTo = (fn: (ask: MainAsk) => void) => void (pass = fn);

/** `run`, done by the main window wherever it's called, which comes forward
 *  unless it's `quiet`. What it's given goes between windows as JSON. */
export function mainOnly<A extends unknown[]>(what: string, run: (...args: A) => void, quiet = false): (...args: A) => void {
  doers.set(what, (args) => run(...(args as A)));
  return (...args) => (OWN_THREAD ? pass({ what, args, quiet }) : run(...args));
}

/** Do what a thread's window asked for. */
export const doAsked = ({ what, args }: MainAsk) => doers.get(what)?.(args);
