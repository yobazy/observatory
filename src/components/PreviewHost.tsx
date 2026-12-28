// The preview (files and the browser tab, Preview.tsx) goes where a card
// asks for it: a card showing Browser or Preview hands it a slot, and the
// one preview panel draws there. With no such card it lies over or beside
// the pane, as Settings has it.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useAppState } from "../nebula/store";
import { showInspectorTab } from "../nebula/inspectorStore";
import { newTab, openDevServer } from "../nebula/browser";
import { previewClosed } from "../nebula/splitsStore";
import type { Agent } from "../nebula/types";
import { PreviewPane } from "./Preview";

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
const setSlot = (el: HTMLElement | null) => {
  if (slot === el) return;
  slot = el;
  listeners.forEach((f) => f());
};

export const usePreviewSlot = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
    () => slot,
  );

/** Mounted once, in the pane's column. */
export function PreviewHost({ docked = false }: { docked?: boolean }) {
  const at = usePreviewSlot();
  const open = !!useAppState().preview;
  // Closing the preview in a card closes the card, or turns a lone one back
  // to the thread, the way it used to close back to the terminal.
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && at) previewClosed();
    was.current = open;
  }, [open, at]);
  return at ? createPortal(<PreviewPane />, at) : <PreviewPane docked={docked} />;
}

/** A card's Browser or Preview: the slot, and a word when nothing is open. */
export function PreviewCard({ agent, browser }: { agent: Agent | undefined; browser: boolean }) {
  const { preview, agentUrls } = useAppState();
  const url = agent ? agentUrls[agent.id]?.[0]?.url : undefined;
  return (
    <>
      <div className="card-preview" ref={setSlot} />
      {!preview && (
        <div className="card-note">
          {browser && url ? (
            <>
              <p>The browser is closed.</p>
              <button className="btn btn-sm" onClick={() => openDevServer(url, agent?.id)}>
                Open {url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
              </button>
            </>
          ) : browser ? (
            <>
              <p>No dev server for this thread yet.</p>
              <div className="card-note-acts">
                <button className="btn btn-sm" onClick={() => newTab("", agent?.id)}>
                  New tab
                </button>
                <button className="btn btn-sm" onClick={() => showInspectorTab("servers")}>
                  Servers
                </button>
              </div>
            </>
          ) : (
            <p>Nothing open in the preview. Open a file from Files, or a link in the thread.</p>
          )}
        </div>
      )}
    </>
  );
}
