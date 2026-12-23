// Threads in windows of their own (thread_window.rs, ThreadWindow.tsx), and
// what the two sides tell each other. A thread's window has its own
// connection to nebula, but the main window keeps the queue and sends from
// it, and says when a turn finishes; so a thread's window sends its changes
// to the queue over, hears the queue back, and says when you're in it.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { IS_WEB, isPreview } from "./client";
import { OWN_THREAD, WINDOW_LABEL } from "./ownThread";
import { adoptQueueChange, noteTyped, onQueueChange, onThreadTyped, windowClosed, type QueueChange } from "./queue";
import { flash, getState, setState, subscribe, type State } from "./store";
import type { Agent } from "./types";
import { heardWindow, windowGone, type ThreadWindowState } from "./windowsOpen";

/** Whether this app can open a thread in a window of its own. */
export const HAS_WINDOWS = !IS_WEB;

/** Open `agent` in its own window, or bring that window forward. */
export async function openThreadWindow(agent: Agent) {
  if (isPreview()) {
    window.open(`${location.pathname}?view=thread&thread=${encodeURIComponent(agent.id)}`, `thread-${agent.id}`, "width=860,height=820");
    return;
  }
  await invoke("open_thread_window", { thread: agent.id, name: agent.name }).catch((e) => flash(`Its window didn't open: ${e}`, 6000));
}

/** The main window's side. Mount once, in the main window. */
export function useThreadWindows() {
  useEffect(() => {
    if (isPreview() || IS_WEB) return;
    let sent: unknown = null;
    const tell = () => {
      const { queue } = getState();
      if (queue === sent) return;
      sent = queue;
      void emit("threads://queue", queue).catch(() => {});
    };
    const offs = [
      listen<ThreadWindowState & { hello?: boolean }>("threads://here", ({ payload }) => {
        heardWindow(payload);
        if (payload.hello) {
          sent = null;
          tell();
        }
      }),
      listen<QueueChange>("threads://queued", ({ payload }) => adoptQueueChange(payload)),
      listen<string>("threads://typed", ({ payload }) => noteTyped(payload)),
      // A page asked for there (a diff to review, a setting) opens here.
      listen<Partial<State>>("threads://show", ({ payload }) => {
        setState(payload);
        void invoke("show_main_window").catch(() => {});
      }),
      listen<string>("threads://gone", ({ payload }) => {
        windowGone(payload);
        windowClosed(payload);
      }),
    ];
    const offStore = subscribe(tell);
    // Windows left open from before this one reloaded say they're there.
    void Promise.all(offs)
      .then(() => emit("threads://ping"))
      .catch(() => {});
    return () => {
      offStore();
      offs.forEach((p) => void p.then((off) => off()));
    };
  }, []);
}

/** A thread window's side. Mount once, there. */
export function useMainWindow() {
  useEffect(() => {
    if (isPreview() || !OWN_THREAD) return;
    const main = (event: string, payload: unknown) => void emitTo("main", event, payload).catch(() => {});
    let said = "";
    const here = (hello = false) => {
      const sel = getState().selectedSession;
      const at: ThreadWindowState = { label: WINDOW_LABEL, thread: sel && "Agent" in sel ? sel.Agent : null, focused: document.hasFocus() };
      const key = JSON.stringify(at);
      if (key === said && !hello) return;
      said = key;
      main("threads://here", { ...at, hello });
    };
    const offQueue = onQueueChange((change) => main("threads://queued", change));
    const typedAt = new Map<string, number>();
    const offTyped = onThreadTyped((agent) => {
      // Every key would be a message; the queue waits ten seconds after one.
      if (Date.now() - (typedAt.get(agent) ?? 0) < 1_000) return;
      typedAt.set(agent, Date.now());
      main("threads://typed", agent);
    });
    const offs = [
      listen<ReturnType<typeof getState>["queue"]>("threads://queue", ({ payload }) => setState({ queue: payload })),
      listen("threads://ping", () => here(true)),
    ];
    void Promise.all(offs).then(() => here(true));
    const look = () => here();
    const offStore = subscribe(() => {
      const s = getState();
      if (s.view === "sessions") return look();
      const { view, review, compare, settingsTab, settingsRow, settingsProject } = s;
      setState({ view: "sessions" });
      main("threads://show", { view, review, compare, settingsTab, settingsRow, settingsProject });
    });
    window.addEventListener("focus", look);
    window.addEventListener("blur", look);
    return () => {
      offQueue();
      offTyped();
      offStore();
      window.removeEventListener("focus", look);
      window.removeEventListener("blur", look);
      offs.forEach((p) => void p.then((off) => off()));
    };
  }, []);
}
