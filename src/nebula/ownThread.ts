// Whether this page is a thread in a window of its own (ThreadWindow.tsx,
// thread_window.rs), and what differs there. The main window does the app's
// work (the queue, notifications, leads); a thread's window only shows it.
// Free of the app, so tests run under plain Node.

/** The thread a page's address says it's the window of, if any. */
export function ownThreadIn(search: string): string | null {
  const q = new URLSearchParams(search);
  return q.get("view") === "thread" ? q.get("thread")?.trim() || null : null;
}

/** The thread this window is for; null in the main window. */
export const OWN_THREAD: string | null = ownThreadIn(globalThis.location?.search ?? "");

/** This window's label, as thread_window.rs names it. */
export const WINDOW_LABEL = OWN_THREAD ? `thread-${OWN_THREAD}` : "main";

/** The name this window hears a daemon event under: a page's listeners hear
 *  every window's events, so each thread window's carry its label. */
export const daemonEvent = (name: string, own = OWN_THREAD) => (own ? `${name}/thread-${own}` : name);
