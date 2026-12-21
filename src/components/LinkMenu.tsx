// Right-click a web link, anywhere in the app: open it in a tab here or in
// your own browser, copy it, or have links go here from now on.
import { useEffect, useState } from "react";
import { openExternal, openHere } from "../nebula/browser";
import { writeClipboard } from "../nebula/clipboard";
import { whereOpened } from "../nebula/runs";
import { flash, getState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { ContextMenu } from "./Menu";

/** Mount once, in the Mac app: the web build's browser has its own menu. */
export function LinkMenu() {
  const [at, setAt] = useState<{ x: number; y: number; url: string; from: string | null } | null>(null);
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      const url = a?.getAttribute("href") ?? "";
      if (!a || !/^https?:\/\//i.test(url)) return;
      e.preventDefault();
      const from = a.closest<HTMLElement>("[data-thread]")?.dataset.thread ?? null;
      setAt({ x: e.clientX, y: e.clientY, url: from ? whereOpened(url, from) : url, from });
    };
    document.addEventListener("contextmenu", onMenu);
    return () => document.removeEventListener("contextmenu", onMenu);
  }, []);
  if (!at) return null;
  const { url, from } = at;
  const here = getState().prefs.webLinksInApp === true;
  return (
    <ContextMenu
      label="Link"
      x={at.x}
      y={at.y}
      onClose={() => setAt(null)}
      items={[
        { label: "Open in a tab here", run: () => openHere(url, from) },
        { label: "Open in your browser", run: () => void openExternal(url) },
        {
          label: "Copy link",
          run: () =>
            void writeClipboard(url).then(
              () => flash("Copied the link", 1500),
              () => flash("Couldn't copy that", 4000),
            ),
        },
        {
          label: "Always open web links here",
          checked: here,
          separated: true,
          run: () => void savePrefs({ ...getState().prefs, webLinksInApp: !here }),
        },
      ]}
    />
  );
}
