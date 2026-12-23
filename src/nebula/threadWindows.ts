// Threads in windows of their own (thread_window.rs, ThreadWindow.tsx), and
// what the two sides tell each other. A thread's window has its own
// connection to nebula, but the main window keeps the queue and sends from
// it, says when a turn finishes, and works out what each thread is doing. So
// a thread's window sends over its changes to the queue, what you answered
// and asked for, and when you're in it, and hears back the queue and what
// the main window shows (mainShows.ts).
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { IS_WEB, isPreview, statusChanged } from "./client";
import { followMain, heardStatuses, promptAnswered } from "./holds";
import { doAsked, passAsksTo, type MainAsk } from "./mainOnly";
import { changesToSend, takeParts, type MainShows } from "./mainShows";
import { OWN_THREAD, WINDOW_LABEL } from "./ownThread";
import { adoptQueueChange, noteTyped, onQueueChange, onThreadTyped, windowClosed, type QueueChange } from "./queue";
import { isInterruptKey } from "./programStatus";
import { flash, getState, listedProject, setState, subscribe, type State } from "./store";
import { inputTaps, onAnyInput } from "./taps";
import { openTab } from "./threadTabsStore";
import { sessionKey, type Agent, type SessionRef } from "./types";
import { anyWindow, heardWindow, windowGone, type ThreadWindowState } from "./windowsOpen";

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
    const shows = changesToSend();
    const tell = () => {
      const { queue } = getState();
      if (anyWindow()) {
        const news = shows.next(getState());
        if (news) void emit("threads://shows", news).catch(() => {});
      }
      if (queue === sent) return;
      sent = queue;
      void emit("threads://queue", queue).catch(() => {});
    };
    const offs = [
      listen<ThreadWindowState & { hello?: boolean }>("threads://here", ({ payload }) => {
        heardWindow(payload);
        if (payload.hello) {
          sent = null;
          shows.again();
          tell();
        }
      }),
      listen<QueueChange>("threads://queued", ({ payload }) => adoptQueueChange(payload)),
      listen<string>("threads://typed", ({ payload }) => noteTyped(payload)),
      // Keys it sent that start or stop a turn, for what watches for them.
      listen<{ session: SessionRef; data: string }>("threads://keys", ({ payload: { session, data } }) => inputTaps.forEach((t) => t(session, data))),
      listen<{ agent: string; since: number }>("threads://answered", ({ payload: { agent, since } }) => {
        const a = getState().agents[agent];
        if (a?.status_changed_at === since) promptAnswered(a);
      }),
      listen<MainAsk>("threads://ask", ({ payload }) => {
        if (!payload.quiet) void invoke("show_main_window").catch(() => {});
        doAsked(payload);
      }),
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

/** Show what the main window does, and pass over what only it can do.
 *  Called before this window connects, so its first list is read this way. */
export function followMainWindow() {
  if (isPreview() || IS_WEB) return passAsksTo(() => flash("That opens in the main window"));
  passAsksTo((ask) => toMain("threads://ask", ask));
  followMain((a) => toMain("threads://answered", { agent: a.id, since: a.status_changed_at }));
}

function heardShows({ threads, parts }: MainShows) {
  if (parts) setState((s) => takeParts(s, parts, s.agents[OWN_THREAD!]?.worktree_id));
  if (threads) for (const { agent, from } of heardStatuses(threads)) statusChanged(agent, from);
}

/** The project it was last in, once known. */
let settled: string | null = null;

/** A thread's window has no list to come back by, so it stays on its thread:
 *  a page asked for there, or another thread or a terminal picked, opens in
 *  the main window. */
function stayOnThread() {
  const s = getState();
  const { view, review, compare, settingsTab, settingsRow, settingsProject, selectedProject, selectedSession: sel } = s;
  const away = sel && !("Agent" in sel && sel.Agent === OWN_THREAD) ? sel : null;
  // "The project you're in" is its thread's, as listed: setState turns another
  // machine's into this Mac's twin of it, so any other id would never settle.
  const own = s.worktrees[s.agents[OWN_THREAD!]?.worktree_id]?.project_id;
  const project = own ? listedProject(s, own) : selectedProject;
  const picked = settled && project === settled && selectedProject !== project ? selectedProject : null;
  settled = project;
  if (view === "sessions" && !away && selectedProject === project) return;
  // One change: each has this run again.
  setState({ view: "sessions", selectedProject: project, ...(away ? { selectedSession: { Agent: OWN_THREAD! } } : {}) });
  if (view !== "sessions") toMain("threads://show", { view, review, compare, settingsTab, settingsRow, settingsProject });
  else if (away) toMain("threads://open", away);
  else if (picked) toMain("threads://show", { view, selectedProject: picked });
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
    const offKeys = onAnyInput((session, data) => {
      // Which key, never what you typed.
      const key = data.includes("\r") ? "\r" : isInterruptKey(data) ? data : null;
      if (key) toMain("threads://keys", { session, data: key });
    });
    const offs = [
      listen<MainShows>("threads://shows", ({ payload }) => heardShows(payload)),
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
      offKeys();
      window.removeEventListener("focus", look);
      window.removeEventListener("blur", look);
      offs.forEach((p) => void p.then((off) => off()));
    };
  }, []);
}
