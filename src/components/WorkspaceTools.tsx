import { newTab } from "../nebula/browser";
import { openView } from "../nebula/splitsStore";
import { OWN_THREAD } from "../nebula/ownThread";
import { IS_WEB } from "../nebula/client";
import { setInspector, toggleInspectorTab, useInspector } from "../nebula/inspectorStore";
import { flash, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { itemKey, itemLabel, itemLocation, itemOfPreview, setItem, siteItem, type WorkspaceItem } from "../nebula/workspaceItems";
import { openItem, previewName, sizePreview } from "../nebula/workspaceDock";
import { changeWorkspaces } from "../nebula/workspaceStore";
import { progress, type Workspace } from "../nebula/workspaces";
import { usePreviewSlot } from "./PreviewHost";

/** The thread stays put as the work beside it changes. A custom layout
 * with its own preview card keeps control of the card's size and position. */
export function WorkspaceTools({ ws, agent, canRead }: { ws: Workspace; agent: Agent; canRead: boolean }) {
  const { preview, agentUrls } = useAppState();
  const { open, tab } = useInspector();
  const slot = usePreviewSlot();
  const { done, all } = progress(ws.plan);
  const plan = open && tab === "plan";
  const here = !preview?.dock || preview.dock.workspace === ws.id;
  const file = preview && here ? preview.files[preview.active] : undefined;
  const shown = !!file && (!!slot || (!open && preview?.dock?.size !== "away"));
  const wide = preview?.dock?.size === "wide";
  const items = ws.items ?? [];
  const active = file && itemOfPreview(file);
  const saved = active && items.some((i) => itemKey(i) === itemKey(active));
  const server = siteItem(agentUrls[agent.id]?.[0]?.url ?? "");
  const show = (item: WorkspaceItem) => void openItem(ws.id, agent.id, item);
  const keep = (item: WorkspaceItem, on: boolean) => void changeWorkspaces((list) => setItem(list, ws.id, item, on, Date.now()));
  function previewWork() {
    if (file) return sizePreview(ws.id, shown ? "away" : "side");
    if (items.length) return show(items[0]);
    if (server) return show(server);
    if (IS_WEB || OWN_THREAD) return flash("Open a file from the thread to preview it here.");
    newTab("", agent.id);
  }
  return (
    <div className="ws-tools" role="group" aria-label="Beside the conversation">
      {!slot && <button type="button" aria-pressed={!shown && !open} onClick={() => {
        if (file) sizePreview(ws.id, "away");
        setInspector({ open: false });
        if (canRead) openView("read");
      }}>Chat</button>}
      <button type="button" aria-pressed={plan} onClick={() => toggleInspectorTab("plan")}>
        Plan{all > 0 && <span className="ws-count">{done}/{all}</span>}
      </button>
      {!slot && (
        <button type="button" aria-pressed={shown} onClick={previewWork}
          title={file ? previewName(file) : server ? itemLocation(server) : "Open a website beside this conversation"}>
          {file || items.length || !server ? "Preview" : "Website"}
        </button>
      )}
      {shown && !slot && <button type="button" title="Resize the preview beside chat" onClick={() => sizePreview(ws.id, wide ? "side" : "wide")}>{wide ? "Shrink" : "Enlarge"}</button>}
      {shown && active && !saved && (active.kind === "site" || active.machine === ws.machine) && (
        <button type="button" className="ws-keep" onClick={() => keep(active, true)} title={`Keep in ${ws.name}: ${itemLocation(active)}`}>+ Keep</button>
      )}
      {items.map((item) => (
        <span key={itemKey(item)} className="ws-item">
          <button type="button" title={itemLocation(item)} onClick={() => show(item)}>{itemLabel(item)}</button>
          <button type="button" aria-label={`Remove ${itemLabel(item)} from workspace`} title="Remove from workspace only" onClick={() => keep(item, false)}>×</button>
        </span>
      ))}
    </div>
  );
}
