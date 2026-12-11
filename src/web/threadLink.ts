// A link to a thread (S48): `/?thread=<agent id>` opens that thread, which is
// where a notification's tap lands (S45, sw.js). Only the web build: the Mac
// app has its own deep links (links.ts).
import { useEffect } from "react";
import { flash, getState, setState, subscribe } from "../nebula/store";
import { selectAgent } from "../components/selectAgent";
import type { Agent } from "../nebula/types";
import { IS_WEB } from "./platform";

export const PARAM = "thread";

/** The address that opens `agent` on this machine's page. */
export function threadLink(agent: Pick<Agent, "id">, origin = location.origin): string {
  return `${origin}/?${PARAM}=${encodeURIComponent(agent.id)}`;
}

/** The thread a page address asks for, if any. */
export function linkedThread(search: string): string | null {
  return new URLSearchParams(search).get(PARAM)?.trim() || null;
}

/** Drop `?thread=` from the address, so back and a reload go to the list. */
function forget() {
  const url = new URL(location.href);
  url.searchParams.delete(PARAM);
  history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** Once the first Snapshot is in, pick the linked thread the way a tap on its
 *  row does, and `open` it (the phone's thread pane). An id this machine
 *  doesn't have leaves the list, and says so. A tap on a notification while
 *  the app is open sends the id here too (sw.js), with no reload. */
export function useThreadLink(open: () => void) {
  useEffect(() => {
    if (!IS_WEB) return;
    let wanted = linkedThread(location.search);
    const land = () => {
      const s = getState();
      if (!wanted || !s.loaded) return;
      const id = wanted;
      wanted = null;
      forget();
      const agent = s.agents[id];
      if (!agent) {
        flash("That thread isn't on this machine");
        return;
      }
      setState({ view: "sessions" });
      selectAgent(agent);
      open();
    };
    const onMessage = (e: MessageEvent) => {
      const msg = e.data as { type?: string; thread?: unknown } | null;
      if (msg?.type !== "open-thread" || typeof msg.thread !== "string") return;
      wanted = msg.thread;
      land();
    };
    const sw = "serviceWorker" in navigator ? navigator.serviceWorker : null;
    sw?.addEventListener("message", onMessage);
    sw?.startMessages();
    const off = subscribe(land);
    land();
    return () => {
      wanted = null;
      off();
      sw?.removeEventListener("message", onMessage);
    };
  }, [open]);
}

/** Copy a thread's link, for the thread's menu on the web. */
export async function copyThreadLink(agent: Agent) {
  const link = threadLink(agent);
  try {
    await navigator.clipboard.writeText(link);
    flash("Link copied");
  } catch {
    // Not a secure page, or no clipboard permission: the old way, and
    // failing that, the link itself to copy by hand.
    if (copyTheOldWay(link)) flash("Link copied");
    else flash(link, 8000);
  }
}

function copyTheOldWay(text: string): boolean {
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.style.position = "fixed";
  box.style.opacity = "0";
  document.body.append(box);
  box.select();
  const ok = document.execCommand("copy");
  box.remove();
  return ok;
}
