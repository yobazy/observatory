// The open threads as tabs over the thread pane (threadTabs.ts): shown from
// the second one, so a single thread looks as it always did. Its row is the
// window's title bar then, level with the traffic lights, and the thread's
// own band goes under it.
import { useEffect, useRef, useState } from "react";
import { fileKey } from "../nebula/readerFileTabs";
import { baseName, closeReaderFile, showFiles } from "../nebula/preview";
import { OWN_THREAD } from "../nebula/ownThread";
import { useAppState } from "../nebula/store";
import { closeOtherTabs, closeTab, openTab, refOf, useThreadTabs } from "../nebula/threadTabsStore";
import { HAS_WINDOWS, openThreadWindow } from "../nebula/threadWindows";
import { sessionKey } from "../nebula/types";
import { useIsPhone } from "../web/phone";
import { AgentIcon } from "./AgentIcon";
import { ContextMenu } from "./Menu";
import { AgentDot } from "./StatusDot";
import "./threadTabs.css";

export function ThreadTabs() {
  const state = useAppState();
  const threads = useThreadTabs();
  const phone = useIsPhone();
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const open = state.selectedSession && sessionKey(state.selectedSession);
  const tabs = OWN_THREAD || phone ? (open ? [open] : []) : threads;
  // Into view when it's opened, not each time something changes: the strip
  // may be scrolled to look at the others.
  const onTab = useRef<HTMLDivElement>(null);
  useEffect(() => void onTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" }), [open, tabs.length]);
  if (!state.readerFiles.length && tabs.length < 2) return null;
  const agentOf = (key: string) => {
    const ref = refOf(key);
    return "Agent" in ref ? state.agents[ref.Agent] : undefined;
  };
  const nameOf = (key: string) => {
    const ref = refOf(key);
    return ("Agent" in ref ? state.agents[ref.Agent]?.name : state.terminals[ref.Terminal]?.name) ?? "Thread";
  };
  const picked = menu && agentOf(menu.key);
  return (
    <div className="thread-tabs top-band" data-tauri-drag-region>
      <div className="thread-tabs-row" role="tablist" aria-label="Open threads and files" data-tauri-drag-region>
        {tabs.map((key) => {
          const agent = agentOf(key);
          const name = nameOf(key);
          const on = key === open;
          return (
            <div
              key={key}
              className={`thread-tab${on ? " is-on" : ""}`}
              title={name}
              // The middle button closes a tab, as in a browser.
              onAuxClick={(e) => e.button === 1 && closeTab(key)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ key, x: e.clientX, y: e.clientY });
              }}
              ref={on ? onTab : undefined}
            >
              <button
                role="tab"
                className="thread-tab-open"
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                onClick={() => openTab(key)}
                onKeyDown={(e) => {
                  const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  const next = tabs[tabs.indexOf(key) + by];
                  if (!by || !next) return;
                  e.preventDefault();
                  openTab(next);
                  const el = e.currentTarget.parentElement?.[by > 0 ? "nextElementSibling" : "previousElementSibling"];
                  el?.querySelector<HTMLElement>("[role=tab]")?.focus();
                }}
              >
                {agent && <AgentDot agent={agent} plate={<AgentIcon agent={agent} size={14} />} />}
                <span className="thread-tab-name">{name}</span>
              </button>
              <button className="thread-tab-x" tabIndex={on ? 0 : -1} aria-label={`Close ${name}'s tab`} title="Close the tab; the thread goes on" onClick={() => closeTab(key)}>
                ×
              </button>
            </div>
          );
        })}
        {state.readerFiles.map((file) => (
          <div key={fileKey(file)} className="thread-tab" title={file.machine ? `${file.machine} · ${file.path}` : file.path} onAuxClick={(e) => e.button === 1 && closeReaderFile(file)}>
            <button role="tab" className="thread-tab-open" aria-selected={false} onClick={() => showFiles([file])}>
              <span className="thread-tab-name">{baseName(file.path)}</span>
            </button>
            <button className="thread-tab-x" aria-label={`Close ${baseName(file.path)}`} onClick={() => closeReaderFile(file)}>×</button>
          </div>
        ))}
      </div>
      {menu && (
        <ContextMenu
          items={[
            ...(picked && HAS_WINDOWS ? [{ label: "Open in new window", run: () => void openThreadWindow(picked) }] : []),
            { label: "Close tab", run: () => closeTab(menu.key), separated: !!picked && HAS_WINDOWS },
            { label: "Close other tabs", run: () => closeOtherTabs(menu.key) },
          ]}
          x={menu.x}
          y={menu.y}
          label="Tab"
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
