// The tabs over the thread pane (threadTabs.ts), kept on this device: they
// follow whichever thread is open, and lose one that's archived or gone.
import { useEffect, useSyncExternalStore } from "react";
import { selectAgent } from "../components/selectAgent";
import { itemOf } from "./itemsNow";
import { allLanded } from "./landed";
import { flash, getState, setState, subscribe, type State } from "./store";
import { added, closed, follow, parseTabs, step } from "./threadTabs";
import { sessionKey, type Agent, type SessionRef } from "./types";

const KEY = "observatory.threadTabs";
const listeners = new Set<() => void>();

function load(): string[] {
  try {
    return parseTabs(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}
let tabs = load();

function set(next: string[]) {
  if (next.length === tabs.length && next.every((t, i) => t === tabs[i])) return;
  tabs = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(tabs));
  } catch {
    // Without storage the tabs last until the app quits.
  }
  listeners.forEach((l) => l());
}

const openKey = (s: State) => (s.selectedSession ? sessionKey(s.selectedSession) : null);
export const refOf = (key: string): SessionRef => (key.startsWith("a:") ? { Agent: key.slice(2) } : { Terminal: key.slice(2) });

/** What a tab holds, while it's there: an archived thread's tab goes. */
const holds = (s: State, key: string) => {
  const ref = refOf(key);
  return "Agent" in ref ? !!s.agents[ref.Agent] && !s.agents[ref.Agent].archived : !!s.terminals[ref.Terminal];
};

let open: string | null = null;
function sync() {
  const s = getState();
  const now = openKey(s);
  let next = tabs;
  if (now && now !== open) next = follow(next, open, now);
  if (now) open = now;
  if (allLanded(s)) next = next.filter((k) => k === now || holds(s, k));
  set(next);
}
sync();
subscribe(sync);

export const useThreadTabs = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => tabs,
  );

/** Open what `key` names, as picking it in the list does. */
export function openTab(key: string) {
  const ref = refOf(key);
  if ("Terminal" in ref) return setState({ view: "sessions", selectedSession: ref });
  const agent = getState().agents[ref.Agent];
  if (agent) selectAgent(agent);
  else flash("This thread hasn't loaded. Its machine may be out of reach.");
}

/** Open `agent` in a tab of its own, beside the open one. */
export function openInNewTab(agent: Agent) {
  const key = sessionKey({ Agent: agent.id });
  set(added(tabs, openKey(getState()), key));
  setState({ view: "sessions" });
  openTab(key);
}

/** The thread a list's row opens: its item's latest when the row stands for
 *  the whole piece of work (S161). */
export function opensAt(a: Agent): Agent {
  const item = itemOf(getState(), a);
  return item.lead.id === a.id ? item.opens : a;
}

/** ⌥-click or the middle button on a thread's row, in any list, opens it in
 *  a tab of its own; ⇧⌘[ and ⇧⌘] step through the tabs. Mount once. */
export function useTabKeys() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!(e.type === "click" ? e.altKey && !e.metaKey && !e.shiftKey : e.button === 1)) return;
      const id = (e.target as Element | null)?.closest?.("[data-agent]")?.getAttribute("data-agent");
      const agent = id ? getState().agents[id] : undefined;
      if (!agent) return;
      e.preventDefault();
      e.stopPropagation();
      openInNewTab(opensAt(agent));
    };
    const onKey = (e: KeyboardEvent) => {
      // The character, shifted or not: which one comes with ⌘ held varies.
      const by = "[{".includes(e.key) ? -1 : "]}".includes(e.key) ? 1 : 0;
      if (!by || !e.metaKey || !e.shiftKey || e.altKey) return;
      e.preventDefault();
      stepTab(by);
    };
    window.addEventListener("click", onClick, true);
    window.addEventListener("auxclick", onClick, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("auxclick", onClick, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
}

export function closeTab(key: string) {
  const { tabs: rest, next } = closed(tabs, openKey(getState()), key);
  // The next one first, so its tab is found rather than put in this one's place.
  if (next) openTab(next);
  set(rest);
}

export const closeOtherTabs = (key: string) => {
  openTab(key);
  // One that hasn't loaded can't be opened: nothing closes for it.
  if (openKey(getState()) === key) set([key]);
};

export function stepTab(by: 1 | -1) {
  const next = step(tabs, openKey(getState()), by);
  if (next) openTab(next);
}
