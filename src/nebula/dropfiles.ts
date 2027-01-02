// Files dropped on a terminal: their paths typed into the session, quoted
// for a shell, the way dropping onto Terminal.app does. Dropped on a
// thread's Read view, they go in its reply box instead. Claude Code turns a
// dropped image path into an attachment. Tauri hands the webview the drop
// (with real paths) as its own event, not as an HTML drop.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { appZoom } from "./appZoom";
import { isPreview, sendInput } from "./client";
import { attachToDraft, picturesIn, shellQuote } from "./drafts";
import { fromHere } from "./carryFiles";
import { clearLimitMenu } from "./limitMenu";
import { baseName } from "./preview";
import { inReading } from "./readingArea";
import { copyOver, failedWords } from "./sendFiles";
import { flash, getState } from "./store";
import type { SessionRef } from "./types";

export { shellQuote };

/** The event New task's box gets files dropped on it by: `detail` is their paths. */
export const TASK_DROP = "observatory:task-drop";

/** `paths`, on this Mac, into the task being written. */
export function addToTask(paths: string[]) {
  fromHere(paths);
  window.dispatchEvent(new CustomEvent(TASK_DROP, { detail: paths }));
}

/** `paths`, on this Mac, attached to `agentId`'s reply, copied to its machine
 *  first when that's another one. */
export function attachTo(agentId: string, paths: string[]) {
  const at = { Agent: agentId };
  const machine = getState().machineOf[agentId];
  if (machine) return dropOver(at, machine, paths, true);
  return putFiles(at, paths, true).then(() => {});
}

/** Which session a point in the window drops onto: an element marked
 *  `data-drop-session` under it (the main terminal, a grid tile). */
function sessionAt(x: number, y: number): SessionRef | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop-session]");
  const key = el?.dataset.dropSession;
  if (!key) return null;
  return key.startsWith("a:") ? { Agent: key.slice(2) } : { Terminal: key.slice(2) };
}

function nameOf(ref: SessionRef): string {
  const s = getState();
  return ("Agent" in ref ? s.agents[ref.Agent]?.name : s.terminals[ref.Terminal]?.name) ?? "the session";
}

/** Mark the drop target under a drag (`is-drop-target`), or none. */
function setOver(key: string | null) {
  document.querySelectorAll<HTMLElement>("[data-drop-session]").forEach((el) => {
    el.classList.toggle("is-drop-target", el.dataset.dropSession === key);
  });
}

/** Files dropped at (`x`, `y`) in the window: their paths go to the
 *  session there. */
export function dropFiles(x: number, y: number, paths: string[]) {
  // On New task's box: into the task, quoted, as a terminal would take them.
  if (paths.length && document.elementFromPoint(x, y)?.closest("[data-drop-task]")) {
    if (paths.some((path) => /[\x00-\x1f\x7f]/.test(path))) return flash("A dropped file's name has a control character in it, so it wasn't added");
    return addToTask(paths);
  }
  const at = sessionAt(x, y);
  if (!at || !paths.length) return;
  // A control character in a name could end the paste early and run
  // the rest as input: refuse rather than guess at quoting it.
  if (paths.some((path) => /[\x00-\x1f\x7f]/.test(path))) {
    flash("A dropped file's name has a control character in it, so it wasn't added");
    return;
  }
  // On a thread's Read view, into the reply you're writing there, where you
  // can see it and say why; its terminal is hidden behind.
  const target = document.elementFromPoint(x, y);
  const reading = "Agent" in at && (inReading(target) || !!target?.closest(".chat.talk"));
  const machine = getState().machineOf["Agent" in at ? at.Agent : at.Terminal];
  if (machine) void dropOver(at, machine, paths, reading);
  else void putFiles(at, paths, reading).then((said) => said && flash(said));
}

/** Dropped on another machine's session: copied there first, as nothing
 *  there can read this Mac's files. */
async function dropOver(at: SessionRef, machine: string, paths: string[], reading: boolean) {
  const id = "Agent" in at ? at.Agent : at.Terminal;
  const link = getState().hubs[machine];
  const what = paths.length === 1 ? baseName(paths[0]) : `${paths.length} files`;
  if (link?.state !== "connected") return flash(`${machine} is out of reach, so ${what} couldn't be copied there. Drop ${paths.length === 1 ? "it" : "them"} again once it's back.`, 6000);
  if (!reading) flash(`Copying ${what} to ${machine}…`);
  const there: string[] = [];
  const failed = await copyOver(id, machine, paths, (path) => sendOver(link.url, id, path), (path) => {
    if ("Agent" in at && reading) attachToDraft(at.Agent, [path]);
    there.push(path);
  });
  // Said in one notice: a second would take the first's place at once.
  const say = (added: string | null) => {
    const said = [failedWords(failed, machine), added].filter(Boolean).join(" ");
    if (said) flash(said, failed.length ? 8000 : undefined);
  };
  if (!there.length) return say(null);
  // They show over the box, which a note would cover.
  if (reading) return say(null);
  // Asked as the copies land, not as you dropped them: a paste could answer
  // whatever it's asking by now.
  const agent = "Agent" in at ? getState().agents[at.Agent] : undefined;
  if (agent?.status === "needs_feedback") {
    const { hasLog } = await import("../components/TurnStrip");
    // No log, no reply box to put them in.
    if (!hasLog(agent)) return say(`${agent.name} is asking you something, so nothing was pasted. Answer it, then drop ${there.length === 1 ? "it" : "them"} again.`);
    attachToDraft(agent.id, there);
    return say(`${agent.name} is asking you something, so ${filesWord(there)} went in your reply instead`);
  }
  say(await putFiles(at, there, false));
}

/** Send one file over; its path there. The browser preview makes one up. */
export function sendOver(url: string, thread: string, path: string): Promise<string> {
  if (!isPreview()) return invoke<string>("send_file_over", { url, thread, path });
  return new Promise((r) => setTimeout(() => r(`/tmp/observatory-uploads/${thread}/${baseName(path)}`), 1500));
}

const filesWord = (paths: string[]) => (paths.length === 1 ? (picturesIn(shellQuote(paths[0])).length ? "a picture" : "a file") : `${paths.length} files`);

/** `paths`, on the session's own machine, into its reply or its terminal:
 *  what to say about it, or null when it shows by itself. */
async function putFiles(at: SessionRef, paths: string[], reading: boolean): Promise<string | null> {
  if ("Agent" in at && reading) {
    attachToDraft(at.Agent, paths);
    return null;
  }
  const text = paths.map(shellQuote).join(" ") + " ";
  // Into an agent, a bracketed paste, so its CLI takes it as pasted
  // text (Claude Code attaches a pasted image path). A shell gets it
  // typed: a program that never turned bracketed paste on would show
  // the markers as text.
  const data = "Agent" in at ? `\x1b[200~${text}\x1b[201~` : text;
  const agent = "Agent" in at ? getState().agents[at.Agent] : undefined;
  try {
    // Under a usage limit's menu it would pick from that (limitMenu.ts).
    if (agent) await clearLimitMenu(agent);
    await sendInput(at, data);
    return `Added ${filesWord(paths)} to ${nameOf(at)}`;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Mount once: highlights the terminal a drag of files is over, and types
 *  their paths into its session on drop. */
export function useFileDrop() {
  useEffect(() => {
    if (isPreview()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      const off = await getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === "leave") return setOver(null);
        // Labeled physical, but on macOS wry reports the view's own points,
        // which are CSS pixels at its medium size (wry wkwebview/drag_drop.rs).
        // At another app size they're that many times a page's (appZoom.ts).
        const by = 1 / appZoom();
        const at = "position" in p ? sessionAt(p.position.x * by, p.position.y * by) : null;
        const key = at ? ("Agent" in at ? `a:${at.Agent}` : `t:${at.Terminal}`) : null;
        if (p.type === "enter" || p.type === "over") return setOver(key);
        setOver(null);
        if (p.type === "drop") dropFiles(p.position.x * by, p.position.y * by, p.paths);
      });
      if (cancelled) off();
      else unlisten = off;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
}
