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
import { openTab } from "./threadTabsStore";
import { sessionKey, type Agent, type SessionRef } from "./types";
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

/** How long the main window waits to hear of a thread or terminal that was
 *  just started from a thread's window. */
const KNOWN_WITHIN_MS = 5_000;

const isHere = (ref: SessionRef) => ("Agent" in ref ? ref.Agent in getState().agents : ref.Terminal in getState().terminals);

/** Open what was picked in a thread's window, once this one knows of it. */
function openHere(ref: SessionRef) {
  void invoke("show_main_window").catch(() => {});
  const go = () => (setState({ view: "sessions" }), openTab(sessionKey(ref)));
  if (isHere(ref)) return go();
  const off = subscribe(() => {
    if (!isHere(ref)) return;
    stop();
    go();
  });
  const t = setTimeout(() => off(), KNOWN_WITHIN_MS);
  const stop = () => (off(), clearTimeout(t));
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
      listen<SessionRef>("threads://open", ({ payload }) => openHere(payload)),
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

const toMain = (event: string, payload: unknown) => void (isPreview() || emitTo("main", event, payload).catch(() => {}));

/** A thread's window has no list to come back by, so it stays on its thread:
 *  a page asked for there, or another thread or a terminal picked, opens in
 *  the main window. */
function stayOnThread() {
  const s = getState();
  const { view, review, compare, settingsTab, settingsRow, settingsProject, selectedSession: sel } = s;
  const away = sel && !("Agent" in sel && sel.Agent === OWN_THREAD) ? sel : null;
  if (view === "sessions" && !away) return;
  setState({ view: "sessions", ...(away ? { selectedSession: { Agent: OWN_THREAD! } } : {}) });
  if (view !== "sessions") toMain("threads://show", { view, review, compare, settingsTab, settingsRow, settingsProject });
  else if (away) toMain("threads://open", away);
}

/** A thread window's side. Mount once, there. */
export function useMainWindow() {
  useEffect(() => (OWN_THREAD ? subscribe(stayOnThread) : undefined), []);
  useEffect(() => {
    if (isPreview() || !OWN_THREAD) return;
    let said = "";
    const here = (hello = false) => {
      const at: ThreadWindowState = { label: WINDOW_LABEL, thread: OWN_THREAD, focused: document.hasFocus() };
      const key = JSON.stringify(at);
      if (key === said && !hello) return;
      said = key;
      toMain("threads://here", { ...at, hello });
    };
    const offQueue = onQueueChange((change) => toMain("threads://queued", change));
    const typedAt = new Map<string, number>();
    const offTyped = onThreadTyped((agent) => {
      // Every key would be a message; the queue waits ten seconds after one.
      if (Date.now() - (typedAt.get(agent) ?? 0) < 1_000) return;
      typedAt.set(agent, Date.now());
      toMain("threads://typed", agent);
    });
    const offs = [
      listen<ReturnType<typeof getState>["queue"]>("threads://queue", ({ payload }) => setState({ queue: payload })),
      listen("threads://ping", () => here(true)),
    ];
    void Promise.all(offs).then(() => here(true));
    const look = () => here();
    window.addEventListener("focus", look);
    window.addEventListener("blur", look);
    return () => {
      offQueue();
      offTyped();
      window.removeEventListener("focus", look);
      window.removeEventListener("blur", look);
      offs.forEach((p) => void p.then((off) => off()));
    };
  }, []);
}
