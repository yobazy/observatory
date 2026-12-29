// Keep the existing preview (including its native webview) mounted while
// the conversation or inspector has the space. No second tab/session store.
import { useLayoutEffect, useRef } from "react";
import { isTab, newTab, openExternal } from "./browser";
import { IS_WEB } from "./client";
import { setInspector, useInspector } from "./inspectorStore";
import { OWN_THREAD } from "./ownThread";
import { describeOn, showFiles, type PreviewFile } from "./preview";
import { flash, getState, setState, useAppState, type State } from "./store";
import { dockSize, itemKey, itemOfPreview, redocked, type Dock, type WorkspaceItem } from "./workspaceItems";
import { workspaceFor } from "./workspaceStore";

function current(s: State) {
  const sel = s.selectedSession;
  return sel && "Agent" in sel ? workspaceFor(s, s.agents[sel.Agent])?.id : undefined;
}

export function sizePreview(workspace: string, size: Dock["size"], active?: number) {
  const s = getState();
  if (!s.preview || current(s) !== workspace) return;
  if (size !== "away") setInspector({ open: false });
  setState({ preview: { ...s.preview, active: active ?? s.preview.active, dock: { workspace, size } } });
}

/** A fresh tab or a file opened in the conversation enters beside it. The
 * inspector and the preview share the space, including when opened by key. */
export function useWorkspaceDock(enabled: boolean) {
  const s = useAppState();
  const inspector = useInspector();
  const place = current(s);
  const ws = enabled ? place : undefined;
  const preview = s.preview;
  const dock = preview?.dock;
  const previous = useRef(preview);
  const agent = s.selectedSession && "Agent" in s.selectedSession ? s.selectedSession.Agent : null;
  const at = useRef({ agent, place });
  useLayoutEffect(() => {
    const was = at.current;
    at.current = { agent, place };
    // Ungrouped, or the open thread taken out or moved, with a preview up.
    const { preview } = getState();
    if (!enabled || !agent || was.agent !== agent || !preview?.dock) return;
    const next = redocked(preview.dock, was.place, place);
    if (next !== preview.dock) setState({ preview: { ...preview, dock: next } });
  }, [enabled, agent, place]);
  useLayoutEffect(() => {
    const fresh = previous.current !== preview;
    previous.current = preview;
    if (fresh && ws && preview && !dock && getState().preview === preview) sizePreview(ws, "side");
  }, [ws, preview, dock]);
  if (!enabled || !preview) return null;
  return dockSize(dock, ws, inspector.open);
}

function matches(file: PreviewFile, item: WorkspaceItem) {
  const other = itemOfPreview(file);
  return other && itemKey(item) === itemKey(other);
}

/** Reuse a tab without navigating again. A slow remote file mustn't appear
 * in a different thread after the user moves on. */
export async function openItem(workspace: string, agent: string, item: WorkspaceItem) {
  const s = getState();
  if (current(s) !== workspace) return;
  const open = s.preview?.files.findIndex((f) => matches(f, item)) ?? -1;
  if (open >= 0) return sizePreview(workspace, "side", open);
  if (item.kind === "site") {
    if (IS_WEB || OWN_THREAD) return void openExternal(item.url);
    newTab(item.url, agent);
    return;
  }
  try {
    const file = await describeOn(item.path, item.machine);
    const now = getState();
    const sel = now.selectedSession;
    if (now.preview?.files[now.preview.active]?.path !== s.preview?.files[s.preview.active]?.path || now.view !== "sessions" || !sel || !("Agent" in sel) || sel.Agent !== agent || current(now) !== workspace) return;
    showFiles([{ ...file, from: agent }]);
  } catch (e) {
    flash(`Couldn't open ${item.path}: ${e instanceof Error ? e.message : e}`);
  }
}

export function previewName(file: PreviewFile) {
  return isTab(file) ? file.page.title || file.page.url || "Browser" : file.path.split("/").pop() || "Preview";
}
