// The thread windows that are open and what each shows, as they tell the
// main window (threadWindows.ts): what notifications (notify.ts) and the
// queue (queue.ts) ask, since a thread can be on screen without being the
// main window's. Free of the app.

export interface ThreadWindowState {
  label: string;
  /** The thread it shows, by agent id. */
  thread: string | null;
  focused: boolean;
}

const open = new Map<string, ThreadWindowState>();

export const heardWindow = (w: ThreadWindowState) => void open.set(w.label, w);
export const windowGone = (label: string) => void open.delete(label);

/** Whether a thread window shows `agent`. */
export const inWindow = (agent: string) => [...open.values()].some((w) => w.thread === agent);
/** Whether you're in a thread window: on `agent`, when one is given. */
export const windowFocused = (agent?: string) => [...open.values()].some((w) => w.focused && (!agent || w.thread === agent));
