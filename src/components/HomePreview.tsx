// One site at a time, only after a click. Don't launch a browser per workspace
// or navigate to addresses that were merely mentioned in a conversation.
import { useEffect, useRef, useState } from "react";
import { openHere, openExternal } from "../nebula/browser";
import { isPreview, IS_WEB } from "../nebula/client";
import { openThread } from "../nebula/miniBoardBridge";
import { DEMO_HTML } from "../nebula/preview";
import { openItem } from "../nebula/workspaceDock";
import { itemLabel, type WorkspaceItem } from "../nebula/workspaceItems";

export interface PreviewChoice {
  selected?: string;
  choose: (key?: string) => void;
}

export function HomePreview({ site, workspace, agent, choice }: {
  site: Extract<WorkspaceItem, { kind: "site" }>;
  workspace?: string;
  agent?: string;
  choice: PreviewChoice;
}) {
  const [large, setLarge] = useState(false);
  const controls = useRef<HTMLButtonElement>(null);
  const demo = isPreview();
  const key = JSON.stringify([workspace, agent, site.url]);
  const looking = choice.selected === key;
  const beside = () => {
    if (!agent || IS_WEB) return void openExternal(site.url);
    openThread(agent);
    if (workspace) void openItem(workspace, agent, site);
    else openHere(site.url, agent);
  };
  useEffect(() => {
    if (!looking) return;
    controls.current?.focus({ preventScroll: true });
    controls.current?.closest(".home-website")?.scrollIntoView({ block: "nearest" });
  }, [looking, large]);
  if (!looking) return (
    <button type="button" className="ws-site" title={site.url} onClick={() => { setLarge(false); choice.choose(key); }}>
      <svg viewBox="0 0 18 16" width="16" height="15" fill="none" stroke="currentColor" aria-hidden><rect x="1" y="1" width="16" height="14" rx="2" /><path d="M1 5h16M3 3h1m1 0h1"/></svg>
      <span>{itemLabel(site)}</span> Preview site
    </button>
  );
  return (
    <div className="home-website">
      <div className="home-website-tools">
        <span title={site.url}>{itemLabel(site)}</span>
        <button ref={controls} type="button" className="link-btn" aria-pressed={large} onClick={() => setLarge(!large)}>{large ? "Shrink" : "Enlarge"}</button>
        <button type="button" className="link-btn" onClick={beside}>{agent && !IS_WEB ? "Open beside chat" : "Open in browser"}</button>
        <button type="button" className="link-btn" onClick={() => choice.choose()}>Close</button>
      </div>
      <div className={large ? "home-site-frame wide" : "home-site-frame"} inert>
        <iframe title={`Preview of ${itemLabel(site)}`} tabIndex={-1} sandbox="allow-scripts" referrerPolicy="no-referrer"
          srcDoc={demo ? DEMO_HTML : undefined} src={demo ? undefined : site.url} />
      </div>
      {!demo && agent && !IS_WEB && <small>If the site blocks previews, open it beside chat.</small>}
    </div>
  );
}
